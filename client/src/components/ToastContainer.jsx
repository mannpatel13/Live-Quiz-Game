import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export default function ToastContainer({ toasts, onDismiss }) {
  if (!toasts || toasts.length === 0) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-full px-4 sm:px-0 pointer-events-none">
      {toasts.map((toast) => {
        const styles =
          toast.type === 'success'
            ? 'border-[#19A879]/30 bg-white text-[#0F172A]'
            : toast.type === 'error'
              ? 'border-red-200 bg-white text-[#0F172A]'
              : 'border-[#3985F7]/30 bg-white text-[#0F172A]';

        const Icon =
          toast.type === 'success'
            ? CheckCircle2
            : toast.type === 'error'
              ? AlertCircle
              : Info;

        const iconColor =
          toast.type === 'success'
            ? 'text-[#19A879]'
            : toast.type === 'error'
              ? 'text-red-500'
              : 'text-[#3985F7]';

        return (
          <div
            key={toast.id}
            className={`pointer-events-auto animate-pop flex items-start gap-3 rounded-2xl border p-3.5 shadow-lg shadow-slate-900/5 ${styles}`}
          >
            <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${iconColor}`} />
            <p className="text-sm font-medium flex-1 leading-snug">{toast.message}</p>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="text-slate-400 hover:text-slate-600 transition-colors"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
