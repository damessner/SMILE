import React, { useId } from 'react';
import { Printer, X } from 'lucide-react';
import { Button, Dialog, IconButton } from './ui';

export interface PrintReportModalShellProps {
  icon?: React.ReactNode;
  title: string;
  titleId?: string;
  printLabel?: string;
  maxWidthClass?: string;
  contentId?: string;
  contentClassName?: string;
  extraActions?: React.ReactNode;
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
  extraActions,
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
      printIsolated
      backdropClassName="p-2 sm:p-4 backdrop-blur-md print:static print:inset-auto print:block print:p-0 print:bg-white"
      panelClassName={`w-full ${maxWidthClass} max-h-[92vh] flex flex-col bg-surface-1 border border-hairline rounded-3xl shadow-lg overflow-hidden print:max-h-none print:h-auto print:w-full print:max-w-none print:rounded-none print:border-none print:shadow-none print:bg-white print:overflow-visible`}
    >
      <div className="shrink-0 sticky top-0 z-10 flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 bg-surface-1 border-b border-hairline text-on-surface print:hidden">
        <div className="flex items-center gap-2 min-w-0">
          {icon}
          <h2 id={titleId} className="font-bold text-sm text-on-surface truncate">
            {title}
          </h2>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {extraActions}
          <Button
            variant="primary"
            size="sm"
            onClick={onPrint}
            className="rounded-xl px-4 py-2 gap-1.5"
          >
            <Printer className="w-4 h-4" />
            <span>{printLabel}</span>
          </Button>
          <IconButton
            label="Schließen"
            variant="secondary"
            onClick={onClose}
            className="text-on-surface-muted hover:text-on-surface bg-surface-2 hover:bg-surface-3 border-transparent"
          >
            <X className="w-5 h-5" />
          </IconButton>
        </div>
      </div>

      <div
        id={contentId}
        className={`flex-1 overflow-y-auto print-paper bg-white text-on-surface print:overflow-visible print:text-black ${contentClassName}`}
      >
        {children}
      </div>
    </Dialog>
  );
};
