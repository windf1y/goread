import { useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpenCheck,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  QrCode,
  RefreshCw,
  ServerOff,
  ShieldCheck,
} from 'lucide-react';
import { ApiError } from '../api';
import { LogoMark } from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { cn } from '../utils';

function AuthIntro() {
  return (
    <section className="auth-intro" aria-label="灯下 GoRead">
      <div className="auth-intro-brand">
        <LogoMark size={46} />
        <span className="auth-intro-name">灯下</span>
        <span className="auth-intro-kicker">GOREAD</span>
      </div>

      <div className="auth-intro-copy">
        <span className="auth-overline">私人阅读室</span>
        <h1>
          把读到的每一页，
          <br />
          留在同一盏灯下。
        </h1>
        <p>书架、进度、书签与笔记，在所有设备之间安静同步。</p>
      </div>

      <ul className="auth-feature-list">
        <li>
          <span className="auth-feature-icon">
            <ShieldCheck size={18} />
          </span>
          <span>
            <strong>访问校验</strong>
            <small>只设口令，无需注册</small>
          </span>
        </li>
        <li>
          <span className="auth-feature-icon">
            <QrCode size={18} />
          </span>
          <span>
            <strong>扫码校验</strong>
            <small>手机扫一下，免输口令</small>
          </span>
        </li>
        <li>
          <span className="auth-feature-icon">
            <BookOpenCheck size={18} />
          </span>
          <span>
            <strong>多端同步</strong>
            <small>网页与 Android App 接续同一页</small>
          </span>
        </li>
      </ul>

      <span className="auth-intro-foot">灯下 GoRead · 自托管私人阅读器</span>
    </section>
  );
}

function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className="auth-shell">
      <div className="auth-card">
        <AuthIntro />
        <section className="auth-form-panel">
          {children}
        </section>
      </div>
      <p className="auth-page-foot">你的书只保存在自己的服务器上。</p>
    </main>
  );
}

export function AuthSplash({ label = '正在检查访问校验…' }: { label?: string }) {
  return (
    <div className="auth-splash" role="status" aria-live="polite">
      <LogoMark size={58} />
      <strong>灯下</strong>
      <span>
        <LoaderCircle size={15} className="spin" />
        {label}
      </span>
    </div>
  );
}

export function AuthUnavailable() {
  const { error, retry } = useAuth();
  const [busy, setBusy] = useState(false);
  const runRetry = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await retry();
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="auth-shell auth-shell-error">
      <section className="auth-error-card" role="alert">
        <span className="auth-error-icon">
          <ServerOff size={26} />
        </span>
        <h1>暂时连不上服务器</h1>
        <p>{error || '请检查网络连接，或确认灯下服务已经启动。'}</p>
        <button type="button" className="btn btn-primary btn-lg" onClick={() => void runRetry()} disabled={busy}>
          <RefreshCw size={16} className={cn(busy && 'spin')} />
          {busy ? '正在重试…' : '重新检查'}
        </button>
      </section>
    </main>
  );
}

function PassphraseField({
  id,
  label,
  value,
  onChange,
  show,
  onToggle,
  placeholder,
  autoComplete,
  invalid,
  describedBy,
  labelExtra,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  show: boolean;
  onToggle: () => void;
  placeholder: string;
  autoComplete: string;
  invalid?: boolean;
  describedBy?: string;
  labelExtra?: ReactNode;
}) {
  return (
    <div className="auth-field">
      <div className="auth-field-top">
        <label className="auth-field-label" htmlFor={id}>
          {label}
        </label>
        {labelExtra}
      </div>
      <div className={cn('auth-input-wrap', invalid && 'has-error')}>
        <LockKeyhole size={17} className="auth-input-icon" aria-hidden="true" />
        <input
          id={id}
          className="auth-input"
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
        <button
          type="button"
          className="auth-eye"
          onClick={onToggle}
          aria-label={show ? '隐藏口令' : '显示口令'}
          title={show ? '隐藏口令' : '显示口令'}
        >
          {show ? <EyeOff size={17} /> : <Eye size={17} />}
        </button>
      </div>
    </div>
  );
}

export function SetupPage() {
  const { setup, retry } = useAuth();
  const id = useId();
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (passphrase.length < 8) {
      setError('校验口令至少需要 8 位。');
      return;
    }
    if (passphrase.length > 128) {
      setError('校验口令不能超过 128 位。');
      return;
    }
    if (!passphrase.trim()) {
      setError('校验口令不能全部是空格。');
      return;
    }
    if (passphrase !== confirm) {
      setError('两次输入的校验口令不一致。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await setup(passphrase);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'AUTH_ALREADY_CONFIGURED') {
        await retry();
        return;
      }
      setError(err instanceof Error ? err.message : '设置失败，请重试。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthFrame>
      <form className="auth-form" onSubmit={(event) => void submit(event)} noValidate>
        <div className="auth-form-heading">
          <span className="auth-form-eyebrow">首次设置</span>
          <h2>设置一个校验口令</h2>
          <p>无需注册，也不用记用户名。以后打开灯下或在 App 里校验时，只需要这一道口令。</p>
        </div>

        <div className="auth-form-fields">
          <PassphraseField
            id={`${id}-passphrase`}
            label="校验口令"
            value={passphrase}
            onChange={(value) => {
              setPassphrase(value);
              if (error) setError(null);
            }}
            show={show}
            onToggle={() => setShow((value) => !value)}
            placeholder="至少 8 位"
            autoComplete="new-password"
            invalid={Boolean(error)}
            describedBy={`${id}-hint`}
          />
          <PassphraseField
            id={`${id}-confirm`}
            label="再输入一次"
            value={confirm}
            onChange={(value) => {
              setConfirm(value);
              if (error) setError(null);
            }}
            show={show}
            onToggle={() => setShow((value) => !value)}
            placeholder="确认校验口令"
            autoComplete="new-password"
            invalid={Boolean(error)}
          />
        </div>

        <p className="auth-field-hint" id={`${id}-hint`}>
          至少 8 位。它只以加盐哈希保存在服务器上，不会明文写入数据库。
        </p>

        {error && (
          <div className="auth-alert" role="alert">
            <AlertCircle size={17} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <button type="submit" className="btn btn-primary btn-lg auth-submit" disabled={busy}>
          {busy ? (
            <>
              <LoaderCircle size={17} className="spin" />
              正在设置…
            </>
          ) : (
            <>
              完成设置并进入
              <ArrowRight size={17} />
            </>
          )}
        </button>

        <p className="auth-form-note">
          设置完成后，网页端和手机端共用这一道校验。以后可在已校验的网页端打开「手机校验」，生成一次性二维码。
        </p>
      </form>
    </AuthFrame>
  );
}

export function VerifyPage() {
  const { verify, retry } = useAuth();
  const id = useId();
  const [passphrase, setPassphrase] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!passphrase) {
      setError('请输入校验口令。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await verify(passphrase);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'AUTH_NOT_CONFIGURED') {
        await retry();
        return;
      }
      setError(err instanceof Error ? err.message : '校验失败，请重试。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthFrame>
      <form className="auth-form" onSubmit={(event) => void submit(event)} noValidate>
        <div className="auth-form-heading">
          <span className="auth-form-eyebrow">
            <ShieldCheck size={13} />
            访问校验
          </span>
          <h2>回到你的书房</h2>
          <p>只需口令，无需用户名。输入校验口令后即可继续上次阅读。</p>
        </div>

        <PassphraseField
          id={`${id}-passphrase`}
          label="校验口令"
          value={passphrase}
          onChange={(value) => {
            setPassphrase(value);
            if (error) setError(null);
          }}
          show={show}
          onToggle={() => setShow((value) => !value)}
          placeholder="输入校验口令"
          autoComplete="current-password"
          invalid={Boolean(error)}
        />

        {error && (
          <div className="auth-alert" role="alert">
            <AlertCircle size={17} aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        <button type="submit" className="btn btn-primary btn-lg auth-submit" disabled={busy}>
          {busy ? (
            <>
              <LoaderCircle size={17} className="spin" />
              正在校验…
            </>
          ) : (
            <>
              校验并进入
              <ArrowRight size={17} />
            </>
          )}
        </button>

        <div className="auth-quick-tip">
          <span className="auth-quick-tip-icon">
            <QrCode size={18} />
          </span>
          <p>
            <strong>在手机上更快：</strong>
            打开 Android App，选择「扫码校验」，对准已校验网页端生成的二维码，即可以一次性配对进入。
          </p>
        </div>
      </form>
    </AuthFrame>
  );
}
