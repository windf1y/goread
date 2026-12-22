import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useApp, type ToastKind } from '../context/AppContext';

const ICONS: Record<ToastKind, typeof Info> = {
  success: CheckCircle2,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};

export function Toasts() {
  const { toasts, dismissToast } = useApp();
  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map((item) => {
        const Icon = ICONS[item.kind];
        return (
          <div key={item.id} className={`toast toast-${item.kind}`}>
            <Icon size={18} className="toast-icon" />
            <span className="toast-message">{item.message}</span>
            {item.actionLabel && (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  item.onAction?.();
                  dismissToast(item.id);
                }}
              >
                {item.actionLabel}
              </button>
            )}
            <button type="button" className="toast-close" onClick={() => dismissToast(item.id)} aria-label="关闭提示">
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
