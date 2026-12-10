import React, { useId } from 'react';
import { Printer, X } from 'lucide-react';
import { Dialog, IconButton } from './ui';

export interface PrintReportModalShellProps {
  icon?: React.ReactNode;
  title: string;
  titleId?: string;
  printLabel?: string;
  maxWidthClass?: string;
  contentId?: string;
  contentClassName?: string;
  onPrint: () => void;
  onClose: () => void;
  children: React.ReactNode;
}

/**
 * Shared modal shell for official printable school reports (KEL & teacher class report).
 * Provides a sticky dark-obsidian screen toolbar (hidden in print), a height-bounded
 * flex container with vertical scrolling on screen, and unobstructed full-page flow in print.
 */
export const PrintReportModalShell: React.FC<PrintReportModalShellProps> = ({
  icon,
  title,
  titleId: explicitTitleId,
  printLabel = 'Drucken / PDF',
  maxWidthClass = 'max-w-4xl',
  contentId,
  contentClassName = 'p-6 print:p-2',
  onPrint,
  onClose,
  children,
}) => {
  const generatedTitleId = useId();
  const titleId = explicitTitleId ?? generatedTitleId;

  return (
    <Dialog
      onClose={onClose}
      labelledBy={titleId}
      backdropClassName="p-2 sm:p-4 backdrop-blur-md print:static print:inset-auto print:block print:p-0 print:bg-white"
      panelClassName={`w-full ${maxWidthClass} max-h-[92vh] flex flex-col bg-slate-900 border border-slate-800 rounded-3xl shadow-lg overflow-hidden print:max-h-none print:h-auto print:w-full print:max-w-none print:rounded-none print:border-none print:shadow-none print:bg-white print:overflow-visible`}
    >
      <div className="shrink-0 sticky top-0 z-10 flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 bg-slate-900 border-b border-slate-800 text-slate-50 print:hidden">
        <div className="flex items-center gap-2 min-w-0">
          {icon}
          <h3 id={titleId} className="font-bold text-sm text-slate-50 truncate">{title}</h3>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onPrint}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm flex items-center gap-1.5 shadow transition"
          >
            <Printer className="w-4 h-4" />
            <span>{printLabel}</span>
          </button>
          <IconButton
            label="Schließen"
            variant="secondary"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-50 bg-slate-800 hover:bg-slate-700 border-transparent"
          >
            <X className="w-5 h-5" />
          </IconButton>
        </div>
      </div>

      <div
        id={contentId}
        className={`flex-1 overflow-y-auto bg-white text-slate-900 print:overflow-visible print:text-black ${contentClassName}`}
      >
        {children}
      </div>
    </Dialog>
  );
};
