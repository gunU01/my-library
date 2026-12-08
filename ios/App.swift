// The web app in a WKWebView, served from the app bundle, plus what a WKWebView lacks: alerts and saving files.
import UIKit
import WebKit
import UniformTypeIdentifiers

@main
class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    window = UIWindow(frame: UIScreen.main.bounds)
    window?.rootViewController = LibraryController()
    window?.overrideUserInterfaceStyle = .dark
    window?.makeKeyAndVisible()
    return true
  }
}

final class LibraryController: UIViewController, WKURLSchemeHandler, WKUIDelegate, WKNavigationDelegate, WKScriptMessageHandler {
  private var web: WKWebView!

  // No service worker or Cache API on this scheme; the files are in the app already.
  // A download link does nothing here, so the backup file is handed to the share sheet.
  private let shim = """
    delete Navigator.prototype.serviceWorker; delete window.caches;
    const blobs = {}, make = URL.createObjectURL.bind(URL), click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = b => { const u = make(b); blobs[u] = b; return u; };
    HTMLAnchorElement.prototype.click = function () {
      const b = blobs[this.href], name = this.download;
      if (!name || !b) return click.call(this);
      b.text().then(text => webkit.messageHandlers.save.postMessage([name, text]));
    };
    """

  override func viewDidLoad() {
    super.viewDidLoad()
    let config = WKWebViewConfiguration()
    config.setURLSchemeHandler(self, forURLScheme: "library")
    config.userContentController.addUserScript(WKUserScript(source: "(() => {\(shim)})()", injectionTime: .atDocumentStart, forMainFrameOnly: true))
    config.userContentController.add(self, name: "save")
    web = WKWebView(frame: view.bounds, configuration: config)
    web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    web.uiDelegate = self
    web.navigationDelegate = self
    web.isOpaque = false
    web.backgroundColor = .black
    web.scrollView.contentInsetAdjustmentBehavior = .never
    view.backgroundColor = .black
    view.addSubview(web)
    web.load(URLRequest(url: URL(string: "library://app/index.html")!))
  }

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    guard let url = task.request.url else { return }
    let path = url.path.count > 1 ? String(url.path.dropFirst()) : "index.html"
    let file = Bundle.main.bundleURL.appendingPathComponent("www").appendingPathComponent(path)
    let data = try? Data(contentsOf: file)
    let type = file.pathExtension == "js" ? "text/javascript" : UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
    task.didReceive(HTTPURLResponse(url: url, statusCode: data == nil ? 404 : 200, httpVersion: nil,
                                    headerFields: ["Content-Type": type + "; charset=utf-8"])!)
    task.didReceive(data ?? Data())
    task.didFinish()
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url, url.scheme == "https" || url.scheme == "http" else { return decisionHandler(.allow) }
    UIApplication.shared.open(url)
    decisionHandler(.cancel)
  }

  private func dialog(_ message: String, _ actions: [UIAlertAction]) {
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    actions.forEach(alert.addAction)
    present(alert, animated: true)
  }

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    dialog(message, [UIAlertAction(title: "확인", style: .default) { _ in completionHandler() }])
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    dialog(message, [UIAlertAction(title: "취소", style: .cancel) { _ in completionHandler(false) },
                     UIAlertAction(title: "확인", style: .default) { _ in completionHandler(true) }])
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let parts = message.body as? [String], parts.count == 2 else { return }
    let file = FileManager.default.temporaryDirectory.appendingPathComponent((parts[0] as NSString).lastPathComponent)
    do { try parts[1].write(to: file, atomically: true, encoding: .utf8) } catch { return dialog("파일을 저장하지 못했습니다.", [UIAlertAction(title: "확인", style: .default)]) }
    let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
    sheet.popoverPresentationController?.sourceView = view
    present(sheet, animated: true)
  }
}
