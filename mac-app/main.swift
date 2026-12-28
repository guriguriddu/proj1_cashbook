import Cocoa
import WebKit

// 캐시북 맥 앱: 배포된 웹앱(Next.js)을 WKWebView로 감싼 얇은 래퍼.
// 앱 주소는 환경변수 CASHBOOK_URL 로 바꿀 수 있다.
let appURL = URL(string: ProcessInfo.processInfo.environment["CASHBOOK_URL"] ?? "https://proj1-cashbook.vercel.app")!
let appHost = appURL.host ?? ""

// Google 로그인은 임베디드 웹뷰 UA를 막기 때문에 Safari UA로 보이게 한다.
let safariUA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var webView: WKWebView!

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default() // 로그인 세션 유지
        config.preferences.javaScriptCanOpenWindowsAutomatically = true

        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.customUserAgent = safariUA
        webView.allowsBackForwardNavigationGestures = true

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 480, height: 860),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false)
        window.title = "캐시북"
        window.contentView = webView
        window.setFrameAutosaveName("CashbookMainWindow")
        if !window.setFrameUsingName("CashbookMainWindow") { window.center() }
        window.makeKeyAndOrderFront(nil)

        buildMenu()
        webView.load(URLRequest(url: appURL))
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // 메뉴: 복사/붙여넣기 단축키가 웹뷰에서 동작하려면 Edit 메뉴가 필요하다.
    func buildMenu() {
        let main = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) {
            let item = NSMenuItem(); main.addItem(item)
            let m = NSMenu(title: title); items.forEach { m.addItem($0) }; item.submenu = m
        }
        add("캐시북", [
            NSMenuItem(title: "캐시북 종료", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        ])
        add("편집", [
            NSMenuItem(title: "실행 취소", action: Selector(("undo:")), keyEquivalent: "z"),
            NSMenuItem(title: "오려두기", action: #selector(NSText.cut(_:)), keyEquivalent: "x"),
            NSMenuItem(title: "복사", action: #selector(NSText.copy(_:)), keyEquivalent: "c"),
            NSMenuItem(title: "붙여넣기", action: #selector(NSText.paste(_:)), keyEquivalent: "v"),
            NSMenuItem(title: "전체 선택", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"),
        ])
        let reload = NSMenuItem(title: "새로고침", action: #selector(reloadPage), keyEquivalent: "r")
        reload.target = self
        let home = NSMenuItem(title: "홈으로", action: #selector(goHome), keyEquivalent: "h")
        home.keyEquivalentModifierMask = [.command, .shift]; home.target = self
        add("보기", [reload, home])
        add("윈도우", [
            NSMenuItem(title: "최소화", action: #selector(NSWindow.miniaturize(_:)), keyEquivalent: "m"),
            NSMenuItem(title: "닫기", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"),
        ])
        NSApp.mainMenu = main
    }
    @objc func reloadPage() { webView.reload() }
    @objc func goHome() { webView.load(URLRequest(url: appURL)) }

    // 앱 도메인과 로그인(구글/수파베이스) 외의 링크는 기본 브라우저로 연다.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let host = url.host else { decisionHandler(.allow); return }
        let inApp = host == appHost || host.hasSuffix(".supabase.co") || host.hasSuffix("google.com") || host.hasSuffix("gstatic.com")
        if action.navigationType == .linkActivated && !inApp {
            NSWorkspace.shared.open(url); decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }

    // window.open / target=_blank → 같은 창에서 열기
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { webView.load(URLRequest(url: url)) }
        return nil
    }

    // 파일 선택 (엑셀·영수증 업로드에 필요)
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { r in completionHandler(r == .OK ? panel.urls : nil) }
    }

    // alert / confirm (삭제 확인창 등)
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = message; a.addButton(withTitle: "확인")
        a.beginSheetModal(for: window) { _ in completionHandler() }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = message
        a.addButton(withTitle: "확인"); a.addButton(withTitle: "취소")
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn) }
    }

    // 파일 다운로드(내보내기 등) 처리
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {}
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(navigationResponse.canShowMIMEType ? .allow : .cancel)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
