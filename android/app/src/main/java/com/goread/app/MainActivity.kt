package com.goread.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.view.Gravity
import android.view.KeyEvent
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.widget.FrameLayout
import android.widget.TextView
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebStorage
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.isVisible
import androidx.core.widget.doAfterTextChanged
import androidx.lifecycle.lifecycleScope
import com.goread.app.databinding.ActivityMainBinding
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.launch
import java.util.Locale
import kotlin.math.max

/**
 * One lightweight Activity:
 *
 *  - Native access-verification screen: passphrase, QR scan, or manual pairing.
 *  - After verification, the existing responsive GoRead web reader runs in a
 *    locked-down same-origin WebView with the session cookie injected natively.
 *
 * There are no accounts or usernames anywhere in this flow. The native layer
 * only calls the unauthenticated verify/pair endpoints and stores the returned
 * session token in Android Keystore-encrypted preferences.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var binding: ActivityMainBinding
    private lateinit var prefs: SharedPreferences
    private lateinit var secureStore: SecureTokenStore
    private lateinit var api: ApiClient

    private var webVisible = false
    private var loginBusy = false
    private var currentServer: String? = null
    private var currentToken: String? = null
    private var currentMode: AccessMode = AccessMode.NONE
    private var webLoadFailed = false
    private var passphraseVisible = false
    private var formattingPairCode = false
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null

    private var diagEnabled = false
    private var diagView: TextView? = null
    private val diagLines = ArrayDeque<String>()

    private enum class AccessMode { TOKEN, OPEN, NONE }

    private val scanLauncher = registerForActivityResult(ScanContract()) { result ->
        val contents = result.contents
        if (!contents.isNullOrBlank()) handleScannedPayload(contents)
    }

    private val cameraPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) {
                launchScanner()
            } else {
                showLoginError(getString(R.string.error_camera_permission))
            }
        }

    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            deliverFileChooserResult(result.resultCode, result.data)
        }

    private val backCallback = object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
            if (loginBusy) return
            when {
                webVisible && binding.webView.canGoBack() -> binding.webView.goBack()
                webVisible -> moveTaskToBack(true)
                else -> finish()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.TRANSPARENT
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        applyWindowInsets()

        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        secureStore = SecureTokenStore(this)
        api = ApiClient { deviceDisplayName() }
        binding.authContent.maxWidthPx = dp(480)
        binding.webErrorContent.maxWidthPx = dp(420)

        diagEnabled = prefs.getBoolean(KEY_DIAG, false)
        configureWebView()
        setupLoginUi()
        // Hidden switch: long-press an empty area of the login screen to toggle diagnostics.
        binding.authContent.setOnLongClickListener {
            diagEnabled = !diagEnabled
            prefs.edit().putBoolean(KEY_DIAG, diagEnabled).apply()
            if (!diagEnabled) {
                diagView?.isVisible = false
                diagLines.clear()
            }
            Toast.makeText(this, if (diagEnabled) "诊断信息：已开启" else "诊断信息：已关闭", Toast.LENGTH_SHORT).show()
            true
        }
        onBackPressedDispatcher.addCallback(this, backCallback)
        restoreSessionOrShowLogin()
        checkForAppUpdate()
    }

    private fun checkForAppUpdate(force: Boolean = false) {
        if (force) {
            Toast.makeText(this, "正在检查更新…", Toast.LENGTH_SHORT).show()
        }
        lifecycleScope.launch {
            when (val result = UpdateChecker.checkForUpdateResult(prefs, BuildConfig.VERSION_NAME, force = force)) {
                is UpdateCheckResult.Available -> {
                    val release = result.release
                    if (isFinishing || isDestroyed) return@launch
                    val message = buildString {
                        append("当前版本：v").append(UpdateChecker.extractTagVersion(BuildConfig.VERSION_NAME))
                        append("\n最新版本：v").append(release.version)
                        if (release.notes.isNotBlank()) {
                            append("\n\n").append(release.notes)
                        }
                    }
                    AlertDialog.Builder(this@MainActivity)
                        .setTitle("发现新版本 v${release.version}")
                        .setMessage(message)
                        .setPositiveButton("立即下载") { _, _ ->
                            try {
                                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(release.downloadUrl)))
                            } catch (_: ActivityNotFoundException) {
                                Toast.makeText(this@MainActivity, "无法打开浏览器，请前往 GitHub Releases 下载", Toast.LENGTH_SHORT).show()
                            }
                        }
                        .setNeutralButton("忽略此版本") { _, _ ->
                            UpdateChecker.skipVersion(prefs, release.version)
                        }
                        .setNegativeButton("稍后提醒", null)
                        .show()
                }
                is UpdateCheckResult.UpToDate -> {
                    if (force && !isFinishing && !isDestroyed) {
                        val ver = UpdateChecker.extractTagVersion(BuildConfig.VERSION_NAME)
                        Toast.makeText(this@MainActivity, "当前已是最新版本（v$ver）", Toast.LENGTH_SHORT).show()
                    }
                }
                is UpdateCheckResult.Error -> {
                    if (force && !isFinishing && !isDestroyed) {
                        Toast.makeText(this@MainActivity, "检查更新失败，请检查网络后重试", Toast.LENGTH_SHORT).show()
                    }
                }
                is UpdateCheckResult.Skipped -> Unit
            }
        }
    }

    private fun applyWindowInsets() {
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(bars.left, bars.top, bars.right, max(bars.bottom, ime.bottom))
            insets
        }
        ViewCompat.requestApplyInsets(binding.root)
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    // Initial routing -------------------------------------------------------------

    private fun restoreSessionOrShowLogin() {
        val server = ServerAddress.normalize(prefs.getString(KEY_LAST_SERVER, "").orEmpty())
        if (server != null) {
            prefillServer(server)
            when (prefs.getString(KEY_ACCESS_MODE, null)) {
                MODE_TOKEN -> {
                    val token = secureStore.loadToken()
                    if (token != null) {
                        openWebView(server, token, AccessMode.TOKEN)
                        return
                    }
                }
                MODE_OPEN -> {
                    openWebView(server, null, AccessMode.OPEN)
                    return
                }
            }
            prefs.edit().remove(KEY_ACCESS_MODE).apply()
        }
        showLogin(null)
    }

    private fun prefillServer(server: String) {
        binding.serverUrl.setText(server)
        binding.pairServerUrl.setText(server)
    }

    private fun showLogin(message: String?) {
        webVisible = false
        loginBusy = false
        binding.busyOverlay.isVisible = false
        binding.webPane.isVisible = false
        binding.webLoading.isVisible = false
        binding.webError.isVisible = false
        binding.loginScroll.isVisible = true
        binding.passphraseInput.text?.clear()
        binding.pairCodeInput.text?.clear()
        passphraseVisible = false
        binding.passphraseInput.setInputType(
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD,
        )
        binding.passphraseToggle.setText(R.string.show_password)
        if (message.isNullOrBlank()) clearLoginError() else showLoginError(message)
        binding.loginScroll.post { binding.loginScroll.scrollTo(0, 0) }
    }

    private fun showLoginError(message: String?, showSetupLink: Boolean = false) {
        binding.loginError.text = message
        binding.loginError.isVisible = !message.isNullOrBlank()
        binding.openBrowserLink.isVisible = showSetupLink
    }

    private fun clearLoginError() {
        binding.loginError.isVisible = false
        binding.openBrowserLink.isVisible = false
    }

    // Login UI --------------------------------------------------------------------

    private fun setupLoginUi() {
        binding.tabPassphrase.setOnClickListener { switchTab(scan = false) }
        binding.tabScan.setOnClickListener { switchTab(scan = true) }
        binding.verifyButton.setOnClickListener { verifyPassphrase() }
        binding.pairButton.setOnClickListener { verifyPairingCode() }
        binding.scanButton.setOnClickListener { requestScan() }
        binding.openBrowserLink.setOnClickListener { openServerInBrowser() }

        binding.passphraseToggle.setOnClickListener { togglePassphraseVisibility() }

        binding.serverUrl.doAfterTextChanged { clearLoginError() }
        binding.passphraseInput.doAfterTextChanged { clearLoginError() }
        binding.pairServerUrl.doAfterTextChanged { clearLoginError() }
        binding.pairCodeInput.doAfterTextChanged { clearLoginError() }

        binding.serverUrl.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_NEXT) {
                binding.passphraseInput.requestFocus()
                true
            } else {
                false
            }
        }
        binding.passphraseInput.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE || actionId == EditorInfo.IME_ACTION_GO) {
                verifyPassphrase()
                true
            } else {
                false
            }
        }
        binding.pairServerUrl.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_NEXT) {
                binding.pairCodeInput.requestFocus()
                true
            } else {
                false
            }
        }
        binding.pairCodeInput.setOnEditorActionListener { _, actionId, _ ->
            if (actionId == EditorInfo.IME_ACTION_DONE || actionId == EditorInfo.IME_ACTION_GO) {
                verifyPairingCode()
                true
            } else {
                false
            }
        }

        binding.pairCodeInput.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) = Unit
            override fun afterTextChanged(text: Editable?) {
                if (formattingPairCode) return
                val raw = text?.toString().orEmpty()
                val formatted = PairingCode.formatTyping(raw)
                if (formatted == raw) return
                formattingPairCode = true
                try {
                    binding.pairCodeInput.setText(formatted)
                    binding.pairCodeInput.setSelection(formatted.length)
                } finally {
                    formattingPairCode = false
                }
            }
        })

        switchTab(scan = false)
    }

    private fun switchTab(scan: Boolean) {
        binding.tabPassphrase.isSelected = !scan
        binding.tabScan.isSelected = scan
        binding.passphrasePanel.isVisible = !scan
        binding.scanPanel.isVisible = scan
        clearLoginError()
        hideKeyboard()
        if (scan) {
            binding.pairServerUrl.setText(binding.serverUrl.text.toString().trim())
        } else {
            binding.serverUrl.setText(binding.pairServerUrl.text.toString().trim())
        }
    }

    private fun togglePassphraseVisibility() {
        passphraseVisible = !passphraseVisible
        val selection = binding.passphraseInput.selectionEnd.coerceAtLeast(0)
        val variation = if (passphraseVisible) {
            InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
        } else {
            InputType.TYPE_TEXT_VARIATION_PASSWORD
        }
        binding.passphraseInput.setInputType(InputType.TYPE_CLASS_TEXT or variation)
        binding.passphraseInput.setSelection(selection.coerceAtMost(binding.passphraseInput.length()))
        binding.passphraseToggle.setText(
            if (passphraseVisible) R.string.hide_password else R.string.show_password,
        )
    }

    private fun setLoginBusy(busy: Boolean, labelRes: Int = R.string.verifying_busy) {
        loginBusy = busy
        binding.busyOverlay.isVisible = busy
        if (busy) binding.busyText.setText(labelRes)
    }

    private fun verifyPassphrase() {
        if (loginBusy) return
        val server = ServerAddress.normalize(binding.serverUrl.text.toString())
        if (server == null) {
            showLoginError(getString(R.string.error_server_invalid))
            binding.serverUrl.requestFocus()
            return
        }
        val passphrase = binding.passphraseInput.text.toString()
        if (passphrase.isEmpty()) {
            showLoginError(getString(R.string.error_passphrase_required))
            binding.passphraseInput.requestFocus()
            return
        }
        hideKeyboard()
        clearLoginError()
        setLoginBusy(true, R.string.verifying_busy)
        lifecycleScope.launch {
            when (val outcome = api.verifyPassphrase(server, passphrase)) {
                is ApiOutcome.Success -> {
                    setLoginBusy(false)
                    val access = outcome.value
                    val mode = if (access.authEnabled && access.token != null) {
                        AccessMode.TOKEN
                    } else {
                        AccessMode.OPEN
                    }
                    persistSession(server, access.token, mode)
                    binding.passphraseInput.text?.clear()
                    openWebView(server, access.token, mode)
                }
                is ApiOutcome.Failure -> {
                    setLoginBusy(false)
                    showLoginError(failureMessage(outcome))
                    if (outcome.code == "AUTH_NOT_CONFIGURED") binding.openBrowserLink.isVisible = true
                }
            }
        }
    }

    private fun requestScan() {
        if (loginBusy) return
        val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) ==
            PackageManager.PERMISSION_GRANTED
        if (granted) {
            launchScanner()
        } else {
            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    private fun launchScanner() {
        try {
            val options = ScanOptions()
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                .setPrompt(getString(R.string.scan_button))
                .setBeepEnabled(false)
                .setOrientationLocked(true)
                .setBarcodeImageEnabled(false)
            scanLauncher.launch(options)
        } catch (_: Exception) {
            showLoginError(getString(R.string.error_camera_unavailable))
        }
    }

    private fun handleScannedPayload(raw: String) {
        if (loginBusy) return
        val payload = PairingPayload.parse(raw)
        if (payload == null) {
            switchTab(scan = true)
            showLoginError(getString(R.string.error_qr_invalid))
            return
        }
        switchTab(scan = true)
        binding.serverUrl.setText(payload.serverUrl)
        binding.pairServerUrl.setText(payload.serverUrl)
        binding.pairCodeInput.setText(payload.code)
        verifyPairingCode()
    }

    private fun verifyPairingCode() {
        if (loginBusy) return
        val server = ServerAddress.normalize(binding.pairServerUrl.text.toString())
        if (server == null) {
            showLoginError(getString(R.string.error_server_invalid))
            binding.pairServerUrl.requestFocus()
            return
        }
        val code = PairingCode.normalize(binding.pairCodeInput.text.toString())
        if (code == null) {
            showLoginError(getString(R.string.error_pair_required))
            binding.pairCodeInput.requestFocus()
            return
        }
        hideKeyboard()
        clearLoginError()
        setLoginBusy(true, R.string.pairing_busy)
        lifecycleScope.launch {
            when (val outcome = api.claimPairing(server, code)) {
                is ApiOutcome.Success -> {
                    setLoginBusy(false)
                    val access = outcome.value
                    val mode = if (access.authEnabled && access.token != null) {
                        AccessMode.TOKEN
                    } else {
                        AccessMode.OPEN
                    }
                    persistSession(server, access.token, mode)
                    openWebView(server, access.token, mode)
                }
                is ApiOutcome.Failure -> {
                    setLoginBusy(false)
                    showLoginError(failureMessage(outcome))
                }
            }
        }
    }

    private fun persistSession(server: String, token: String?, mode: AccessMode) {
        val editor = prefs.edit().putString(KEY_LAST_SERVER, server)
        when (mode) {
            AccessMode.TOKEN -> {
                if (token != null) {
                    val saved = secureStore.saveToken(token)
                    if (!saved) Toast.makeText(this, R.string.error_secure_storage, Toast.LENGTH_LONG).show()
                }
                editor.putString(KEY_ACCESS_MODE, MODE_TOKEN)
            }
            AccessMode.OPEN -> {
                secureStore.clear()
                editor.putString(KEY_ACCESS_MODE, MODE_OPEN)
            }
            AccessMode.NONE -> {
                secureStore.clear()
                editor.remove(KEY_ACCESS_MODE)
            }
        }
        editor.apply()
    }

    private fun failureMessage(failure: ApiOutcome.Failure): String {
        return when (failure.code) {
            "ERR_HOST" -> getString(R.string.error_network_host)
            "ERR_CONNECT" -> getString(R.string.error_network_connect)
            "ERR_TIMEOUT" -> getString(R.string.error_network_timeout)
            "ERR_SSL" -> getString(R.string.error_network_ssl)
            "ERR_IO" -> getString(R.string.error_network_io)
            "ERR_REDIRECT" -> getString(R.string.error_redirect)
            "INVALID_RESPONSE" -> getString(R.string.error_invalid_response)
            "ERR_UNKNOWN" -> getString(R.string.error_unknown)
            "INVALID_CODE" -> getString(R.string.error_pair_required)
            else -> failure.message.ifBlank { getString(R.string.error_unknown) }
        }
    }

    private fun openServerInBrowser() {
        val server = ServerAddress.normalize(binding.serverUrl.text.toString())
            ?: ServerAddress.normalize(binding.pairServerUrl.text.toString())
        if (server == null) {
            showLoginError(getString(R.string.error_server_invalid))
            return
        }
        openExternalUri(Uri.parse("$server/"))
    }

    // Native <-> WebView handoff ---------------------------------------------------

    private fun openWebView(server: String, token: String?, mode: AccessMode) {
        currentServer = server
        currentToken = token
        currentMode = mode
        webVisible = true
        webLoadFailed = false
        loginBusy = false
        hideKeyboard()
        binding.loginScroll.isVisible = false
        binding.webPane.isVisible = true
        binding.webError.isVisible = false
        binding.webLoading.isVisible = true
        binding.busyOverlay.isVisible = false
        diagLines.clear()
        diagView?.isVisible = false
        injectSessionCookie { loadWebApp(server) }
    }

    /**
     * Writes the session cookie and only then runs [onReady]. Cookie writes are
     * asynchronous in WebView; loading before they land makes the first status
     * request go out unauthenticated, which the web app reports as an expired session.
     */
    private fun injectSessionCookie(onReady: () -> Unit) {
        val server = currentServer ?: return
        val cookies = CookieManager.getInstance()
        cookies.setAcceptCookie(true)
        cookies.setAcceptThirdPartyCookies(binding.webView, false)
        val token = currentToken
        val value = if (currentMode == AccessMode.TOKEN && token != null) {
            SessionCookie.cookieValue(token, server.startsWith("https://"))
        } else {
            "${SessionCookie.NAME}=; Path=/; Max-Age=0"
        }
        var done = false
        fun finish() {
            if (done) return
            done = true
            cookies.flush()
            onReady()
        }
        cookies.setCookie(server, value) { accepted ->
            if (!accepted) reportDiag("setCookie rejected by WebView")
            finish()
        }
        // Safety net in case the callback is never delivered by an old WebView.
        binding.webView.postDelayed({ finish() }, 1500)
    }

    /**
     * Opens the reader. If this WebView refused the injected cookie, falls back to a
     * POST exchange so the server itself issues the cookie in a normal response.
     */
    private fun loadWebApp(server: String) {
        val token = currentToken
        if (currentMode == AccessMode.TOKEN && token != null) {
            val stored = CookieManager.getInstance().getCookie(server).orEmpty().contains(SessionCookie.NAME)
            if (!stored) {
                reportDiag("cookie was not stored by WebView; using server exchange")
                binding.webView.postUrl("$server/api/auth/session/exchange", "token=$token".toByteArray())
                return
            }
        }
        binding.webView.loadUrl("$server/")
    }
    private fun showWebError(message: String) {
        webLoadFailed = true
        binding.webLoading.isVisible = false
        binding.webErrorDetail.text = message
        binding.webError.isVisible = true
    }

    private fun retryWebLoad() {
        val server = currentServer ?: return
        webLoadFailed = false
        binding.webError.isVisible = false
        binding.webLoading.isVisible = true
        injectSessionCookie { loadWebApp(server) }
    }

    /**
     * Ends access from the browser side: clears the local token, WebView cookie
     * and cached library data, then shows the native verification screen again.
     */
    private fun leaveWebAccess(message: String?) {
        val server = currentServer ?: ServerAddress.normalize(prefs.getString(KEY_LAST_SERVER, "").orEmpty())
        secureStore.clear()
        prefs.edit().remove(KEY_ACCESS_MODE).apply()
        if (server != null) {
            CookieManager.getInstance().setCookie(server, "${SessionCookie.NAME}=; Path=/; Max-Age=0")
            CookieManager.getInstance().flush()
        }
        WebStorage.getInstance().deleteAllData()
        binding.webView.clearCache(true)
        binding.webView.stopLoading()
        binding.webView.loadUrl("about:blank")
        currentServer = null
        currentToken = null
        currentMode = AccessMode.NONE
        webVisible = false
        webLoadFailed = false
        binding.webPane.isVisible = false
        binding.webLoading.isVisible = false
        binding.webError.isVisible = false
        binding.busyOverlay.isVisible = false
        loginBusy = false
        binding.loginScroll.isVisible = true
        if (server != null) {
            ServerAddress.normalize(server)?.let { prefillServer(it) }
        }
        clearLoginError()
        if (!message.isNullOrBlank()) showLoginError(message)
        binding.loginScroll.post { binding.loginScroll.scrollTo(0, 0) }
        hideKeyboard()
    }

    private fun handleAuthInvalidated(reason: String?) {
        if (!webVisible) return
        val server = currentServer
        val sent = server?.let { CookieManager.getInstance().getCookie(it) }.orEmpty()
        reportDiag(
            "auth invalidated: reason=$reason mode=$currentMode tokenLen=${currentToken?.length} " +
                "cookieSent=${sent.contains(SessionCookie.NAME)} server=$server",
        )
        val message = if (reason == "logout") {
            getString(R.string.session_logged_out)
        } else {
            getString(R.string.session_expired)
        }
        leaveWebAccess(message)
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun onAuthInvalidated(reason: String?) {
            runOnUiThread {
                handleAuthInvalidated(reason)
            }
        }

        @JavascriptInterface
        fun getAppVersion(): String = UpdateChecker.extractTagVersion(BuildConfig.VERSION_NAME)

        @JavascriptInterface
        fun checkForUpdate() {
            runOnUiThread {
                checkForAppUpdate(force = true)
            }
        }

        @JavascriptInterface
        fun setScreenBrightness(level: Float) {
            runOnUiThread {
                val clamped = level.coerceIn(0.05f, 1.0f)
                val lp = window.attributes
                lp.screenBrightness = clamped
                window.attributes = lp
            }
        }
    }

    // On-screen diagnostics ---------------------------------------------------------

    private fun webViewVersion(): String = try {
        val pkg = WebView.getCurrentWebViewPackage()
        "${pkg?.packageName} ${pkg?.versionName}"
    } catch (_: Exception) {
        "unknown"
    }

    /** Shows WebView problems on screen so a blank page can be diagnosed without adb. Tap to dismiss. */
    private fun reportDiag(line: String) {
        if (!diagEnabled) return
        runOnUiThread {
            diagLines.addLast(line.take(400))
            while (diagLines.size > 8) diagLines.removeFirst()
            val view = diagView ?: TextView(this).also { tv ->
                tv.setBackgroundColor(Color.parseColor("#E6000000"))
                tv.setTextColor(Color.WHITE)
                tv.textSize = 11f
                tv.setPadding(dp(10), dp(10), dp(10), dp(10) + dp(24))
                tv.setTextIsSelectable(false)
                tv.setOnClickListener { it.isVisible = false }
                binding.root.addView(
                    tv,
                    FrameLayout.LayoutParams(
                        FrameLayout.LayoutParams.MATCH_PARENT,
                        FrameLayout.LayoutParams.WRAP_CONTENT,
                        Gravity.BOTTOM,
                    ),
                )
                diagView = tv
            }
            view.text = "GoRead diag (tap to hide)\nWebView ${webViewVersion()}\nAndroid ${Build.VERSION.RELEASE} / ${Build.MODEL}\n" +
                diagLines.joinToString("\n")
            view.isVisible = true
        }
    }

    private fun checkPageRendered() {
        binding.webView.postDelayed({
            if (!webVisible || webLoadFailed) return@postDelayed
            binding.webView.evaluateJavascript(
                "(function(){var r=document.getElementById('root');return r?r.childElementCount:-1;})()",
            ) { value ->
                val count = value?.trim('"')?.toIntOrNull() ?: -2
                if (count <= 0) reportDiag("6s after load: #root has no content (result=$value, url=${binding.webView.url})")
            }
        }, 6000)
    }
    // WebView ---------------------------------------------------------------------

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        val webView = binding.webView
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mediaPlaybackRequiresUserGesture = true
            safeBrowsingEnabled = true
            builtInZoomControls = false
            displayZoomControls = false
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString GoReadAndroid/${BuildConfig.VERSION_NAME}"
        }
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, false)
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                if (sameAsCurrentServer(uri)) return false
                val scheme = uri.scheme?.lowercase(Locale.ROOT)
                if (scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tel") {
                    openExternalUri(uri)
                }
                return true
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (webVisible && !webLoadFailed && !url.isNullOrBlank() && url != "about:blank") {
                    binding.webLoading.isVisible = false
                    checkPageRendered()
                }
            }

            override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                reportDiag("WebView render process gone (crashed=${detail?.didCrash()})")
                return true
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?,
            ) {
                super.onReceivedError(view, request, error)
                reportDiag("load error: ${error?.errorCode} ${error?.description} ${request?.url}")
                if (webVisible && request?.isForMainFrame == true) {
                    showWebError(getString(R.string.web_error_subtitle))
                }
            }

            override fun onReceivedHttpError(
                view: WebView?,
                request: WebResourceRequest?,
                errorResponse: WebResourceResponse?,
            ) {
                super.onReceivedHttpError(view, request, errorResponse)
                if (webVisible && request?.isForMainFrame == true && (errorResponse?.statusCode ?: 0) >= 500) {
                    showWebError(getString(R.string.web_error_subtitle))
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage?): Boolean {
                if (message?.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    reportDiag("JS error: ${message?.message()} (${message?.sourceId()?.substringAfterLast('/')}:${message?.lineNumber()})")
                }
                return super.onConsoleMessage(message)
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = filePathCallback
                return try {
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                        if (fileChooserParams?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        }
                    }
                    fileChooserLauncher.launch(Intent.createChooser(intent, getString(R.string.choose_file)))
                    true
                } catch (_: Exception) {
                    pendingFileCallback = null
                    filePathCallback.onReceiveValue(null)
                    false
                }
            }
        }
        webView.addJavascriptInterface(AndroidBridge(), "GoReadAndroid")

        binding.webRetryButton.setOnClickListener { retryWebLoad() }
        binding.webSwitchButton.setOnClickListener { leaveWebAccess(null) }
    }

    private fun deliverFileChooserResult(resultCode: Int, data: Intent?) {
        val callback = pendingFileCallback ?: return
        pendingFileCallback = null
        if (resultCode != RESULT_OK || data == null) {
            callback.onReceiveValue(null)
            return
        }
        val clip = data.clipData
        val uris: Array<Uri>? = when {
            clip != null -> Array(clip.itemCount) { index -> clip.getItemAt(index).uri }
            data.data != null -> arrayOf(data.data!!)
            else -> null
        }
        callback.onReceiveValue(uris)
    }

    private fun sameAsCurrentServer(uri: Uri): Boolean {
        val server = currentServer?.let { Uri.parse(it) } ?: return false
        return uri.scheme.equals(server.scheme, ignoreCase = true) &&
            uri.host.equals(server.host, ignoreCase = true) &&
            effectivePort(uri) == effectivePort(server)
    }

    private fun effectivePort(uri: Uri): Int {
        if (uri.port != -1) return uri.port
        return if (uri.scheme.equals("https", ignoreCase = true)) 443 else 80
    }

    private fun openExternalUri(uri: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, R.string.error_open_browser, Toast.LENGTH_LONG).show()
        } catch (_: Exception) {
            Toast.makeText(this, R.string.error_open_browser, Toast.LENGTH_LONG).show()
        }
    }

    private fun hideKeyboard() {
        val imm = getSystemService(InputMethodManager::class.java) ?: return
        imm.hideSoftInputFromWindow(binding.root.windowToken, 0)
    }

    private fun deviceDisplayName(): String {
        val manufacturer = Build.MANUFACTURER.orEmpty().trim()
            .takeIf { it.isNotBlank() }
            ?.replaceFirstChar { if (it.isLowerCase()) it.titlecase(Locale.ROOT) else it.toString() }
            ?: "Android"
        val model = Build.MODEL.orEmpty().trim()
        val label = when {
            model.isBlank() -> "$manufacturer · Android"
            model.startsWith(manufacturer, ignoreCase = true) -> "$manufacturer · $model"
            else -> "$manufacturer $model · Android"
        }
        return label.take(60)
    }

    // Lifecycle -------------------------------------------------------------------

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (webVisible && (event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN || event.keyCode == KeyEvent.KEYCODE_VOLUME_UP)) {
            val url = binding.webView.url.orEmpty()
            if (url.contains("/read/")) {
                if (event.action == KeyEvent.ACTION_DOWN) {
                    val dir = if (event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) "next" else "prev"
                    binding.webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('goread:volume-key',{detail:{direction:'$dir'}}));",
                        null,
                    )
                }
                return true
            }
        }
        return super.dispatchKeyEvent(event)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingShareIntent(intent)
    }

    private fun handleIncomingShareIntent(intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_VIEW) return
        val uri: Uri = when (action) {
            Intent.ACTION_VIEW -> intent.data ?: return
            Intent.ACTION_SEND -> {
                @Suppress("DEPRECATION")
                intent.getParcelableExtra(Intent.EXTRA_STREAM) ?: return
            }
            else -> return
        }
        val server = currentServer ?: run {
            Toast.makeText(this, "请先连接到灯下服务器后再导入电子书", Toast.LENGTH_LONG).show()
            return
        }
        Toast.makeText(this, "正在导入分享的电子书…", Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            val ok = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                uploadSharedUri(server, uri)
            }
            if (ok) {
                Toast.makeText(this@MainActivity, "已导入到灯下书架", Toast.LENGTH_SHORT).show()
                if (webVisible) binding.webView.reload()
            } else {
                Toast.makeText(this@MainActivity, "导入失败，请确认格式受支持且已通过校验", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun uploadSharedUri(server: String, uri: Uri): Boolean {
        return try {
            val name = contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) c.getString(0) else null
            } ?: uri.lastPathSegment?.substringAfterLast('/') ?: "shared-book.epub"
            val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return false
            if (bytes.isEmpty()) return false
            val boundary = "----GoReadShare${System.currentTimeMillis()}"
            val conn = (java.net.URL("${server.trimEnd('/')}/api/books").openConnection() as java.net.HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 15_000
                readTimeout = 60_000
                setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
                CookieManager.getInstance().getCookie(server)?.let { setRequestProperty("Cookie", it) }
                currentToken?.let { setRequestProperty("Authorization", "Bearer $it") }
            }
            conn.outputStream.use { out ->
                val header = "--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"$name\"\r\nContent-Type: application/octet-stream\r\n\r\n"
                out.write(header.toByteArray(Charsets.UTF_8))
                out.write(bytes)
                out.write("\r\n--$boundary--\r\n".toByteArray(Charsets.UTF_8))
            }
            val code = conn.responseCode
            conn.disconnect()
            code in 200..299 || code == 409
        } catch (_: Exception) {
            false
        }
    }

    override fun onResume() {
        super.onResume()
        if (webVisible) binding.webView.onResume()
    }

    override fun onPause() {
        if (webVisible) binding.webView.onPause()
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
        if (::binding.isInitialized) binding.webView.destroy()
        super.onDestroy()
    }

    companion object {
        private const val PREFS_NAME = "goread_app"
        private const val KEY_LAST_SERVER = "last_server"
        private const val KEY_ACCESS_MODE = "access_mode"
        private const val KEY_DIAG = "diagnostics"
        private const val MODE_TOKEN = "token"
        private const val MODE_OPEN = "open"
    }
}
