import { Video, Square } from "lucide-react";

interface TopBarProps {
  isActive: boolean;
  isStarting: boolean;
  onToggleSession: () => void;
}

export function TopBar({ isActive, isStarting, onToggleSession }: TopBarProps) {
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-4">
        <a
          href="#studio"
          className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          بصيرة الصوت
        </a>

        <nav
          aria-label="التنقل الرئيسي"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
        >
          <a
            href="#studio"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            الاستوديو المباشر
          </a>
          <a
            href="#how-it-works"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            آلية العمل
          </a>
          <a
            href="#history"
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            السجل المحفوظ
          </a>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={onToggleSession}
            disabled={isStarting}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 ${
              isActive
                ? "bg-rose-600 text-white hover:bg-rose-700 focus-visible:outline-rose-600"
                : "bg-teal-700 text-white hover:bg-teal-800 focus-visible:outline-teal-700"
            } disabled:opacity-60`}
          >
            {isActive ? (
              <>
                <Square className="h-4 w-4 fill-current" aria-hidden="true" />
                <span>إيقاف الجلسة</span>
              </>
            ) : (
              <>
                <Video className="h-4 w-4" aria-hidden="true" />
                <span>{isStarting ? "جاري الفتح..." : "فتح الكاميرا والتحدث"}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
