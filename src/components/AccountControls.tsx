import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Check,
  CircleCheck,
  Copy,
  LoaderCircle,
  LogOut,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { PairingCodeInfo, PairingStatus } from '../../shared/types';
import { ApiError, authApi } from '../api';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { isNativeApp } from '../nativeBridge';
import { buildPairingUri, isLoopbackOrigin, normalizePhoneOrigin } from '../pairing';
import { cn } from '../utils';
import { Modal } from './Modal';

interface PairingContextValue {
  openPairing: () => void;
}

const PairingContext = createContext<PairingContextValue | null>(null);

export function usePairing(): PairingContextValue {
  const value = useContext(PairingContext);
  if (!value) throw new Error('usePairing must be used inside PairingProvider');
  return value;
}

export function PairingProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const value = useMemo<PairingContextValue>(() => ({ openPairing: () => setOpen(true) }), []);
  return (
    <PairingContext.Provider value={value}>
      {children}
      {open && <PairingModal onClose={() => setOpen(false)} />}
    </PairingContext.Provider>
  );
}

interface ActivePairing extends PairingCodeInfo {
  /** Local monotonic-ish deadline derived from ttlSeconds, immune to clock skew between server/browser. */
  localDeadline: number;
}

function formatRemaining(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

function PairingModal({ onClose }: { onClose: () => void }) {
  const [pairing, setPairing] = useState<ActivePairing | null>(null);
  const [phoneOrigin, setPhoneOrigin] = useState(() => window.location.origin);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<PairingStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const [copied, setCopied] = useState(false);
  const [locallyExpired, setLocallyExpired] = useState(false);
  const requestSeq = useRef(0);
  const copyTimer = useRef<number | null>(null);

  const normalizedOrigin = useMemo(() => normalizePhoneOrigin(phoneOrigin), [phoneOrigin]);
  const originLooksLocal = normalizedOrigin ? isLoopbackOrigin(normalizedOrigin) : false;
  const remaining = pairing ? Math.max(0, Math.ceil((pairing.localDeadline - now) / 1000)) : 0;
  const used = Boolean(status?.used);
  const expired = !used && Boolean(locallyExpired || status?.expired || (pairing && remaining <= 0));

  const generate = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    // Drop the previous code immediately: creating a new one invalidates it
    // server-side, so an in-flight status poll must not mark the new QR expired.
    setPairing(null);
    setStatus(null);
    setLocallyExpired(false);
    setCopied(false);
    try {
      const info = await authApi.createPairing();
      if (seq !== requestSeq.current) return;
      setNow(Date.now());
      setStatus(null);
      setLocallyExpired(false);
      setPairing({ ...info, localDeadline: Date.now() + info.ttlSeconds * 1000 });
    } catch (err) {
      if (seq !== requestSeq.current) return;
      setPairing(null);
      setError(err instanceof Error ? err.message : '二维码生成失败，请稍后重试。');
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void generate();
    return () => {
      requestSeq.current += 1;
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, [generate]);

  useEffect(() => {
    if (!pairing) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [pairing]);

  // Poll while the modal is open so the web page confirms when the phone has
  // paired. Stop as soon as the code is used or expired.
  useEffect(() => {
    if (!pairing || used || expired) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const next = await authApi.pairingStatus(pairing.code);
        if (!cancelled) setStatus(next);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && (err.code === 'PAIR_CODE_NOT_FOUND' || err.code === 'PAIR_CODE_INVALID')) {
          setLocallyExpired(true);
        }
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 1800);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pairing, used, expired]);

  useEffect(() => {
    let cancelled = false;
    if (!pairing || !normalizedOrigin) {
      setQrDataUrl(null);
      return;
    }
    setQrDataUrl(null);
    QRCode.toDataURL(buildPairingUri(normalizedOrigin, pairing.code), {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 420,
      color: { dark: '#10151cff', light: '#fffdf8ff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setError('二维码绘制失败，请点击刷新重试。');
      });
    return () => {
      cancelled = true;
    };
  }, [pairing, normalizedOrigin]);

  const copyCode = async () => {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.code);
      setCopied(true);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError('复制失败，请手动选择配对码复制。');
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="手机校验 · 扫码配对"
      subtitle="用灯下 Android App 扫描二维码，免输口令进入书房。"
      icon={<QrCode size={22} />}
      className="pairing-modal"
      footer={
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          完成
        </button>
      }
    >
      <div className="pairing-layout">
        <div className="pairing-visual">
          <div
            className={cn('pairing-qr', used && 'is-used', expired && 'is-expired')}
          >
            {used ? (
              <div className="pairing-overlay is-success">
                <CircleCheck size={40} />
                <strong>已连接</strong>
                <span>{status?.deviceName ? `${status.deviceName} 已通过校验` : '手机已通过校验'}</span>
              </div>
            ) : expired ? (
              <div className="pairing-overlay">
                <RefreshCw size={32} />
                <strong>二维码已过期</strong>
                <span>刷新后重新扫码</span>
              </div>
            ) : qrDataUrl && normalizedOrigin ? (
              <img src={qrDataUrl} alt="手机校验配对二维码" draggable={false} />
            ) : loading ? (
              <LoaderCircle size={34} className="spin pairing-qr-placeholder" />
            ) : (
              <QrCode size={52} className="pairing-qr-placeholder" />
            )}
          </div>

          {pairing && !used && !expired && (
            <div className="pairing-code-row">
              <div className="pairing-code-text">
                <span>配对码</span>
                <code className="pairing-code" aria-label="配对码">
                  {pairing.code}
                </code>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm pairing-copy-btn"
                onClick={() => void copyCode()}
                aria-label="复制配对码"
              >
                {copied ? <Check size={14} /> : <Copy size={14} />}
                {copied ? '已复制' : '复制'}
              </button>
            </div>
          )}
        </div>

        <div className="pairing-side">
          {used ? (
            <div className="pairing-result" role="status">
              <strong>手机已就绪</strong>
              <p>{status?.deviceName || 'Android 设备'} 已通过配对校验。打开 App 就能接着阅读。</p>
            </div>
          ) : (
            <>
              <ol className="pairing-steps">
                <li>
                  <span>1</span>
                  <p>
                    打开 <strong>灯下 Android App</strong>，在「扫码校验」页点击扫描。
                  </p>
                </li>
                <li>
                  <span>2</span>
                  <p>对准左侧二维码；无法扫码时，在 App 内手动输入配对码。</p>
                </li>
                <li>
                  <span>3</span>
                  <p>配对成功后手机自动进入书架，无需再输校验口令。</p>
                </li>
              </ol>
              <div className={cn('pairing-timer', expired && 'is-expired')} role="status" aria-live="polite">
                {loading && !pairing ? (
                  '正在生成一次性二维码…'
                ) : expired ? (
                  '二维码已失效，请点击刷新。'
                ) : (
                  <>
                    <span className="sync-dot" />
                    二维码 <strong>{formatRemaining(remaining)}</strong> 后失效，仅可使用一次
                  </>
                )}
              </div>
            </>
          )}

          {error && (
            <div className="auth-alert" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="pairing-origin-field">
            <label className="auth-field-label" htmlFor="pairing-phone-origin">
              手机访问地址
            </label>
            <input
              id="pairing-phone-origin"
              className={cn('pairing-origin-input', !normalizedOrigin && 'is-invalid')}
              value={phoneOrigin}
              onChange={(event) => setPhoneOrigin(event.target.value)}
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder="http://192.168.1.8:8787"
              aria-invalid={!normalizedOrigin || undefined}
            />
            {!normalizedOrigin ? (
              <p className="pairing-origin-hint is-warning">请输入以 http:// 或 https:// 开头的服务器根地址。</p>
            ) : originLooksLocal ? (
              <p className="pairing-origin-hint is-warning">
                这是本机地址，手机无法连接。请改成电脑的局域网 IP 或公网 HTTPS 域名。
              </p>
            ) : (
              <p className="pairing-origin-hint">二维码会使用这个地址连接你的灯下服务器。</p>
            )}
          </div>

          <button
            type="button"
            className="btn btn-secondary pairing-refresh"
            onClick={() => void generate()}
            disabled={loading}
          >
            <RefreshCw size={15} className={cn(loading && 'spin')} />
            {loading ? '正在生成…' : '刷新二维码'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function useEndVerification() {
  const { endVerification } = useAuth();
  const { toast } = useApp();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await endVerification();
    } catch (err) {
      toast(err instanceof Error ? err.message : '暂时无法退出校验，请检查网络后重试。', 'error');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [endVerification, toast]);
  return { busy, run };
}

export function PairingIconButton({ className }: { className?: string }) {
  const { openPairing } = usePairing();
  const { status } = useAuth();
  if (!status?.authEnabled || isNativeApp()) return null;
  return (
    <button
      type="button"
      className={cn('icon-btn', className)}
      onClick={openPairing}
      aria-label="手机校验（扫码配对）"
      title="手机校验 · 扫码配对"
    >
      <QrCode size={18} />
    </button>
  );
}

export function EndVerificationIconButton({ className }: { className?: string }) {
  const { busy, run } = useEndVerification();
  const { status } = useAuth();
  if (!status?.authEnabled) return null;
  return (
    <button
      type="button"
      className={cn('icon-btn', className)}
      onClick={() => void run()}
      aria-label="退出校验"
      title="退出校验"
      disabled={busy}
    >
      <LogOut size={17} />
    </button>
  );
}

export function SidebarVerification() {
  const { status } = useAuth();
  if (!status?.authEnabled) return null;
  return (
    <div className="sidebar-verification">
      <span className="sidebar-verification-label">
        <ShieldCheck size={14} />
        访问校验已开启
      </span>
      <div className="sidebar-verification-actions">
        <PairingIconButton />
        <EndVerificationIconButton />
      </div>
    </div>
  );
}

export function AccountPanel() {
  const { status } = useAuth();
  const { openPairing } = usePairing();
  const { busy, run } = useEndVerification();
  const native = isNativeApp();
  if (!status?.authEnabled) return null;
  return (
    <section className="stats-panel account-panel">
      <div className="stats-panel-head">
        <div>
          <h2>访问校验</h2>
        </div>
        <span className="account-panel-pill">
          <ShieldCheck size={14} /> <span>已通过校验</span>
        </span>
      </div>
      <div className="account-panel-body">
        <p>
          {native
            ? '当前 Android App 已通过访问校验。退出后会回到 App 的校验页，需要重新输入口令或扫码。'
            : '当前设备已通过访问校验。无需用户名或注册，只有一道共享口令；手机可通过一次性二维码快捷校验。'}
        </p>
        <div className="account-panel-actions">
          {!native && (
            <button type="button" className="btn btn-primary" onClick={openPairing}>
              <QrCode size={16} />
              用手机扫码校验
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => void run()} disabled={busy}>
            <LogOut size={16} />
            <span>{busy ? '正在退出…' : '退出校验'}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
