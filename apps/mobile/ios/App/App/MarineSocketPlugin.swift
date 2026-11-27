import Foundation
import Capacitor
import Network

/// Native iOS / iPadOS Capacitor Plugin providing direct raw TCP, UDP, and UDP Multicast sockets
/// via Apple's Network.framework so iPads and iPhones connect straight to Actisense W2K-2,
/// Yacht Devices YDWG-02, NMEA 0183 Wi-Fi muxes, Victron Venus MQTT, and Navico GoFree MFDs
/// without needing an external bridge server.
@objc(MarineSocketPlugin)
public class MarineSocketPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MarineSocketPlugin"
    public let jsName = "MarineSocket"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "connectTcp", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "sendTcp", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "listenUdp", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise)
    ]

    private let queue = DispatchQueue(label: "io.helmsk.marinesocket", qos: .userInitiated)
    private var tcpConnections: [String: NWConnection] = [:]
    private var udpListeners: [String: NWListener] = [:]
    private var multicastGroups: [String: NWConnectionGroup] = [:]

    @objc func connectTcp(_ call: CAPPluginCall) {
        guard let id = call.getString("id"),
              let host = call.getString("host"),
              let portVal = call.getInt("port"),
              let port = NWEndpoint.Port(rawValue: UInt16(portVal)) else {
            call.reject("Missing id, host, or port")
            return
        }

        closeInternal(id: id)
        let conn = NWConnection(host: NWEndpoint.Host(host), port: port, using: .tcp)
        tcpConnections[id] = conn

        conn.stateUpdateHandler = { [weak self] state in
            switch state {
            case .ready:
                self?.notifyListeners("socketState", data: ["id": id, "state": "connected"])
                self?.receiveTcpLoop(id: id, conn: conn)
            case .failed(let err):
                self?.notifyListeners("socketState", data: ["id": id, "state": "error", "message": err.localizedDescription])
            case .cancelled:
                self?.notifyListeners("socketState", data: ["id": id, "state": "disconnected"])
            default:
                break
            }
        }

        conn.start(queue: queue)
        call.resolve(["id": id])
    }

    private func receiveTcpLoop(id: String, conn: NWConnection) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, isComplete, error in
            if let data = data, !data.isEmpty {
                let b64 = data.base64EncodedString()
                let text = String(data: data, encoding: .utf8) ?? ""
                self?.notifyListeners("socketData", data: [
                    "id": id,
                    "text": text,
                    "base64": b64
                ])
            }
            if let error = error {
                self?.notifyListeners("socketState", data: ["id": id, "state": "error", "message": error.localizedDescription])
                return
            }
            if isComplete {
                self?.notifyListeners("socketState", data: ["id": id, "state": "disconnected"])
                return
            }
            self?.receiveTcpLoop(id: id, conn: conn)
        }
    }

    @objc func sendTcp(_ call: CAPPluginCall) {
        guard let id = call.getString("id"), let conn = tcpConnections[id] else {
            call.reject("Unknown TCP connection")
            return
        }
        let payload: Data
        if let b64 = call.getString("base64"), let decoded = Data(base64Encoded: b64) {
            payload = decoded
        } else if let text = call.getString("text") {
            payload = Data(text.utf8)
        } else {
            call.reject("Missing text or base64 payload")
            return
        }

        conn.send(content: payload, completion: .contentProcessed { error in
            if let error = error {
                call.reject(error.localizedDescription)
            } else {
                call.resolve()
            }
        })
    }

    @objc func listenUdp(_ call: CAPPluginCall) {
        guard let id = call.getString("id"),
              let portVal = call.getInt("port"),
              let port = NWEndpoint.Port(rawValue: UInt16(portVal)) else {
            call.reject("Missing id or port")
            return
        }

        closeInternal(id: id)

        // Navico GoFree multicast discovery (239.2.1.1:2052) uses NWConnectionGroup
        if let multicastAddr = call.getString("multicastGroup"), !multicastAddr.isEmpty {
            do {
                let group = try NWMulticastGroup(for: [.hostPort(host: NWEndpoint.Host(multicastAddr), port: port)])
                let params = NWParameters.udp
                params.allowLocalEndpointReuse = true
                let connGroup = NWConnectionGroup(with: group, using: params)
                multicastGroups[id] = connGroup

                connGroup.setReceiveHandler(maximumMessageSize: 4096, rejectOversizedMessages: true) { [weak self] _, content, _ in
                    if let content = content, let text = String(data: content, encoding: .utf8) {
                        self?.notifyListeners("socketData", data: ["id": id, "text": text])
                    }
                }
                connGroup.stateUpdateHandler = { [weak self] state in
                    if case .ready = state {
                        self?.notifyListeners("socketState", data: ["id": id, "state": "connected"])
                    }
                }
                connGroup.start(queue: queue)
                call.resolve(["id": id])
            } catch {
                call.reject("Multicast group error: \(error.localizedDescription)")
            }
            return
        }

        // Standard UDP broadcast/unicast listener (NMEA 0183 / Actisense / YDWG UDP)
        do {
            let params = NWParameters.udp
            params.allowLocalEndpointReuse = true
            let listener = try NWListener(using: params, on: port)
            udpListeners[id] = listener

            listener.newConnectionHandler = { [weak self] conn in
                conn.start(queue: self!.queue)
                conn.receiveMessage { data, _, _, _ in
                    if let data = data, let text = String(data: data, encoding: .utf8) {
                        self?.notifyListeners("socketData", data: ["id": id, "text": text])
                    }
                    conn.cancel()
                }
            }
            listener.start(queue: queue)
            notifyListeners("socketState", data: ["id": id, "state": "connected"])
            call.resolve(["id": id])
        } catch {
            call.reject("UDP listener error: \(error.localizedDescription)")
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        if let id = call.getString("id") {
            closeInternal(id: id)
        }
        call.resolve()
    }

    private func closeInternal(id: String) {
        tcpConnections.removeValue(forKey: id)?.cancel()
        udpListeners.removeValue(forKey: id)?.cancel()
        multicastGroups.removeValue(forKey: id)?.cancel()
    }
}
