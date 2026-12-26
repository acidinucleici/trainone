import UIKit
import WebKit
import AVFoundation
import UserNotifications

/// Contiene la web app TrainOne e le offre le funzioni native tramite
/// window.webkit.messageHandlers.trainone.postMessage({ type, … }).
final class WebViewController: UIViewController, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate {
    static let background = UIColor(red: 0.043, green: 0.047, blue: 0.063, alpha: 1)
    private static let timerNotificationId = "trainone.timer"

    private var webView: WKWebView!
    private var pageLoaded = false
    private var pendingScripts: [String] = []
    private var askedNotifications = false

    // MARK: - Setup

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(AppSchemeHandler(), forURLScheme: AppSchemeHandler.scheme)
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let content = WKUserContentController()
        content.add(WeakMessageHandler(self), name: "trainone")
        let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
        let build = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "0"
        let bootstrap = "window.TrainOneNative = { platform: 'ios', version: '\(version)', build: '\(build)' };"
        content.addUserScript(WKUserScript(source: bootstrap, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        config.userContentController = content

        let wv = WKWebView(frame: .zero, configuration: config)
        wv.isOpaque = false
        wv.backgroundColor = Self.background
        wv.scrollView.backgroundColor = Self.background
        wv.scrollView.contentInsetAdjustmentBehavior = .never   // la pagina gestisce le safe area
        wv.scrollView.bounces = false
        wv.allowsBackForwardNavigationGestures = true           // swipe per tornare dall'editor
        wv.uiDelegate = self
        wv.navigationDelegate = self
        if #available(iOS 16.4, *) { wv.isInspectable = true }
        webView = wv
        view = wv
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        // "-startPath editor/" (solo per i test automatici) apre direttamente un'altra pagina
        var start = AppSchemeHandler.origin
        let args = ProcessInfo.processInfo.arguments
        if let i = args.firstIndex(of: "-startPath"), i + 1 < args.count { start += args[i + 1] }
        webView.load(URLRequest(url: URL(string: start)!))
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    // MARK: - Messaggi dalla pagina

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        if type != "log" && type != "haptic" { NSLog("[TrainOne] bridge: %@", type) }
        switch type {
        case "keepAwake":
            let on = body["on"] as? Bool ?? false
            UIApplication.shared.isIdleTimerDisabled = on
            if on {
                try? AVAudioSession.sharedInstance().setActive(true)
                requestNotificationPermission()
            }
        case "scheduleTimer":
            guard let at = (body["at"] as? NSNumber)?.doubleValue else { return }
            scheduleTimerNotification(at: at / 1000,
                                      title: body["title"] as? String ?? "TrainOne",
                                      body: body["body"] as? String ?? "")
        case "cancelTimer":
            UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [Self.timerNotificationId])
        case "haptic":
            haptic(body["style"] as? String ?? "light")
        case "share":
            share(text: body["text"] as? String ?? "", filename: body["filename"] as? String ?? "trainone.json")
        case "copy":
            UIPasteboard.general.string = body["text"] as? String ?? ""
        case "log":
            NSLog("[TrainOne] %@", String(describing: body["message"] ?? ""))
        default:
            break
        }
    }

    // MARK: - Funzioni native

    private func requestNotificationPermission() {
        guard !askedNotifications else { return }
        askedNotifications = true
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { _, _ in }
    }

    /// Notifica a fine recupero: suona anche con lo schermo bloccato o l'app in background.
    private func scheduleTimerNotification(at: TimeInterval, title: String, body: String) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [Self.timerNotificationId])
        let interval = at - Date().timeIntervalSince1970
        guard interval > 1 else { return }
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: interval, repeats: false)
        center.add(UNNotificationRequest(identifier: Self.timerNotificationId, content: content, trigger: trigger)) { _ in }
    }

    private func haptic(_ style: String) {
        switch style {
        case "success": UINotificationFeedbackGenerator().notificationOccurred(.success)
        case "medium": UIImpactFeedbackGenerator(style: .medium).impactOccurred()
        default: UIImpactFeedbackGenerator(style: .light).impactOccurred()
        }
    }

    private func share(text: String, filename: String) {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(filename)
        guard (try? text.write(to: url, atomically: true, encoding: .utf8)) != nil else { return }
        let vc = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        vc.popoverPresentationController?.sourceView = view
        presenter.present(vc, animated: true)
    }

    private func openExternal(_ url: URL) {
        UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }

    // MARK: - File e link aperti dall'esterno

    func handleOpen(url: URL) {
        if url.isFileURL {
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let text = try? String(contentsOf: url, encoding: .utf8) else { return }
            let t = jsString(text)
            runWhenLoaded("""
            if (window.trainoneImport) { window.trainoneImport(\(t)); }
            else { sessionStorage.setItem('trainone.pendingImport', \(t)); location.href = '\(AppSchemeHandler.origin)'; }
            """)
        } else if url.scheme == "trainone",
                  let comps = URLComponents(url: url, resolvingAgainstBaseURL: false),
                  let remote = comps.queryItems?.first(where: { $0.name == "url" || $0.name == "config" })?.value {
            let r = jsString(remote)
            runWhenLoaded("""
            if (window.trainoneImportURL) { window.trainoneImportURL(\(r)); }
            else { location.href = '\(AppSchemeHandler.origin)?config=' + encodeURIComponent(\(r)); }
            """)
        }
    }

    private func runWhenLoaded(_ script: String) {
        if pageLoaded { webView.evaluateJavaScript(script, completionHandler: nil) }
        else { pendingScripts.append(script) }
    }

    /// Stringa Swift -> letterale JavaScript sicuro
    private func jsString(_ s: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [s]),
              let arr = String(data: data, encoding: .utf8) else { return "\"\"" }
        return String(arr.dropFirst().dropLast())
    }

    // MARK: - Navigazione

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageLoaded = true
        let scripts = pendingScripts
        pendingScripts.removeAll()
        scripts.forEach { webView.evaluateJavaScript($0, completionHandler: nil) }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        pageLoaded = false
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() else {
            decisionHandler(.allow)
            return
        }
        if ["app", "about", "blob", "data"].contains(scheme) {
            decisionHandler(.allow)
        } else {
            // link esterni (video YouTube, siti): app YouTube o Safari
            openExternal(url)
            decisionHandler(.cancel)
        }
    }

    /// target="_blank" (es. pulsante ▶ Video)
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { openExternal(url) }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    // MARK: - alert / confirm / prompt della pagina

    private var presenter: UIViewController {
        var vc: UIViewController = self
        while let p = vc.presentedViewController { vc = p }
        return vc
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        presenter.present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Annulla", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        presenter.present(a, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { tf in
            tf.text = defaultText
            tf.keyboardType = .URL
            tf.autocapitalizationType = .none
            tf.autocorrectionType = .no
        }
        a.addAction(UIAlertAction(title: "Annulla", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { [weak a] _ in completionHandler(a?.textFields?.first?.text) })
        presenter.present(a, animated: true)
    }
}

/// Evita il ciclo di riferimenti tra WKUserContentController e il controller.
private final class WeakMessageHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        target?.userContentController(c, didReceive: m)
    }
}
