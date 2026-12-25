import React from 'react';
import {
  BookOpen,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  GraduationCap,
  HelpCircle,
  History,
  Mail,
  Sparkles,
  X,
} from 'lucide-react';
import type { User } from '../types';
import { Button, Dialog, ScrollableRegion } from './ui';
import {
  LATEST_RELEASE,
  RELEASES,
  formatReleaseDate,
  type Release,
  type ReleaseNoteKind,
} from '../lib/releases';

const HELP_LINKS: Array<{
  title: string;
  subtitle: string;
  href: string;
  external: boolean;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}> = [
  {
    title: 'Benutzerhandbuch (PDF)',
    subtitle: 'Bedienung & Schulalltag',
    href: '/docs/SMILE_Benutzerhandbuch.pdf',
    external: true,
    icon: BookOpen,
  },
  {
    title: 'Bewertungs-Guide (PDF)',
    subtitle: 'Beurteilung & Export',
    href: '/docs/SMILE_Bewertungs_Guide.pdf',
    external: true,
    icon: ClipboardCheck,
  },
  {
    title: 'FAQ & Support-Seite',
    subtitle: 'WLAN, Login & Face ID',
    href: '/docs/support.html',
    external: true,
    icon: HelpCircle,
  },
  {
    title: 'Support per E-Mail',
    subtitle: 'smile@ms-telfs.at',
    href: 'mailto:smile@ms-telfs.at',
    external: false,
    icon: Mail,
  },
];

const KIND_META: Record<ReleaseNoteKind, { label: string; className: string }> = {
  feature: { label: 'Neu', className: 'bg-emerald-500/15 text-positive border-emerald-500/30' },
  improvement: { label: 'Verbessert', className: 'bg-sky-500/15 text-info border-sky-500/30' },
  fix: { label: 'Behoben', className: 'bg-amber-500/15 text-caution border-amber-500/30' },
  security: { label: 'Sicherheit', className: 'bg-rose-500/15 text-critical border-rose-500/30' },
};

const ReleaseNoteList: React.FC<{ release: Release; dense?: boolean }> = ({ release, dense }) => (
  <ul className={dense ? 'space-y-1.5' : 'space-y-2.5'}>
    {release.notes.map((note, index) => {
      const meta = KIND_META[note.kind];
      return (
        <li key={`${release.version}-${index}`} className="flex items-start gap-2.5">
          <span
            className={`mt-0.5 shrink-0 rounded-md border px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wide ${meta.className}`}
          >
            {meta.label}
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold leading-snug text-on-surface">{note.title}</p>
            {note.text && (
              <p className="mt-0.5 text-sm leading-relaxed text-on-surface-muted">{note.text}</p>
            )}
          </div>
        </li>
      );
    })}
  </ul>
);

export interface WhatsNewDialogProps {
  currentUser: User;
  onClose: () => void;
  onOpenHistory: () => void;
}

/**
 * One-time notice after a release: the newest entry of `RELEASES`.
 *
 * Visibility is decided by the caller (App): the seen flag is written the moment
 * the dialog opens, so it shows exactly once per teacher and release.
 */
export const WhatsNewDialog: React.FC<WhatsNewDialogProps> = ({
  currentUser,
  onClose,
  onOpenHistory,
}) => {
  const release = LATEST_RELEASE;
  const displayName = currentUser.teacher?.fullName?.trim() || currentUser.username;

  return (
    <Dialog
      onClose={onClose}
      labelledBy="whats-new-title"
      panelClassName="w-full max-w-xl max-h-[90vh] overflow-hidden rounded-3xl border border-hairline-strong bg-surface-1 shadow-2xl flex flex-col animate-modal-in"
    >
      <div className="flex items-start justify-between gap-3 border-b border-hairline bg-surface-0/60 px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-amber-500/30 bg-amber-500/15 text-caution">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h2 id="whats-new-title" className="text-lg font-black leading-tight text-on-surface">
              Was ist neu in SMILE?
            </h2>
            <p className="mt-0.5 text-sm font-semibold text-on-surface-muted">
              Version {release.version} · {formatReleaseDate(release.date)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Hinweis schließen"
          className="pressable focus-ring rounded-xl p-2 text-on-surface-muted transition hover:bg-surface-2 hover:text-on-surface"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      <ScrollableRegion
        aria-label={`Was ist neu in SMILE? Version ${release.version}`}
        className="flex-1 space-y-3 px-5 py-4"
      >
        <p className="text-sm leading-relaxed text-on-surface-variant">
          Hallo {displayName},
        </p>
        <p className="text-sm leading-relaxed text-on-surface-variant">{release.summary}</p>
        <ReleaseNoteList release={release} />
        <p className="text-2xs leading-relaxed text-on-surface-muted">
          Dieser Hinweis erscheint nur einmal pro Update. Den vollständigen Versionsverlauf findest
          du jederzeit über das Fragezeichen (?) in der Kopfzeile.
        </p>
      </ScrollableRegion>

      <div className="flex flex-col-reverse gap-2 border-t border-hairline bg-surface-0/60 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
        <button
          type="button"
          onClick={onOpenHistory}
          className="pressable focus-ring inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-hairline-strong bg-surface-2 px-3.5 text-sm font-bold text-on-surface transition hover:bg-surface-bright"
        >
          <History className="h-4 w-4" aria-hidden="true" />
          <span>Alle Änderungen ansehen</span>
        </button>
        <Button
          variant="primary"
          onClick={onClose}
          className="px-4 font-black"
        >
          <span>Verstanden</span>
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </Dialog>
  );
};

export interface ReleaseHistoryModalProps {
  onClose: () => void;
  onStartTour: () => void;
}

/**
 * Help menu (?) content: the complete release history with every changelog entry,
 * plus the entry point to the onboarding tour.
 */
export const ReleaseHistoryModal: React.FC<ReleaseHistoryModalProps> = ({
  onClose,
  onStartTour,
}) => (
  <Dialog
    onClose={onClose}
    labelledBy="release-history-title"
    panelClassName="w-full max-w-3xl max-h-[90vh] overflow-hidden rounded-3xl border border-hairline-strong bg-surface-1 shadow-2xl flex flex-col animate-modal-in"
  >
    <div className="flex items-start justify-between gap-3 border-b border-hairline bg-surface-0/60 px-5 py-4">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-accent/30 bg-accent/15 text-accent">
          <History className="h-5 w-5" aria-hidden="true" />
        </div>
        <div>
          <h2 id="release-history-title" className="text-lg font-black leading-tight text-on-surface">
            Hilfe &amp; Versionsverlauf
          </h2>
          <p className="mt-0.5 text-sm font-semibold text-on-surface-muted">
            Alle Releases im Überblick · aktuell Version {LATEST_RELEASE.version}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Versionsverlauf schließen"
        className="pressable focus-ring rounded-xl p-2 text-on-surface-muted transition hover:bg-surface-2 hover:text-on-surface"
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>

    <ScrollableRegion aria-label="Hilfe & Versionsverlauf" className="flex-1 space-y-4 px-5 py-4">
      <section
        aria-labelledby="help-support-heading"
        className="rounded-2xl border border-hairline-strong bg-surface-0/50 p-4"
      >
        <div className="mb-3">
          <h3 id="help-support-heading" className="text-base font-bold leading-tight text-on-surface">
            Hilfe &amp; Support
          </h3>
          <p className="mt-0.5 text-sm text-on-surface-muted">
            Handbücher, häufige Fragen und direkter Kontakt
          </p>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {HELP_LINKS.map((item) => {
            const Icon = item.icon;
            return (
              <a
                key={item.href}
                href={item.href}
                target={item.external ? '_blank' : undefined}
                rel={item.external ? 'noopener noreferrer' : undefined}
                className="group pressable focus-ring flex items-center justify-between gap-3 rounded-xl border border-hairline bg-surface-2/70 p-3 transition hover:border-hairline-strong hover:bg-surface-2"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-hairline bg-surface-1 text-on-surface-variant">
                    <Icon className="h-4 w-4" aria-hidden={true} />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold text-on-surface">{item.title}</div>
                    <div className="mt-0.5 truncate text-2xs text-on-surface-muted">
                      {item.subtitle}
                    </div>
                  </div>
                </div>
                <ExternalLink
                  className="h-4 w-4 shrink-0 text-on-surface-muted transition group-hover:text-on-surface"
                  aria-hidden={true}
                />
              </a>
            );
          })}
        </div>
      </section>

      {RELEASES.map((release, index) => (
        <section
          key={release.version}
          aria-label={`Version ${release.version}`}
          className={`rounded-2xl border p-4 ${
            index === 0
              ? 'border-amber-500/35 bg-amber-500/5'
              : 'border-hairline bg-surface-0/40'
          }`}
        >
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span
              className={`rounded-lg border px-2 py-0.5 text-sm font-black ${
                index === 0
                  ? 'border-amber-500/40 bg-amber-500/15 text-caution'
                  : 'border-hairline-strong bg-surface-2 text-on-surface-variant'
              }`}
            >
              v{release.version}
            </span>
            <span className="text-sm font-bold text-on-surface-muted">
              {formatReleaseDate(release.date)}
            </span>
            {index === 0 && (
              <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-2xs font-bold uppercase tracking-wide text-positive">
                Aktuell
              </span>
            )}
          </div>
          <h3 className="text-base font-bold leading-tight text-on-surface">{release.title}</h3>
          <p className="mb-3 mt-1 text-sm leading-relaxed text-on-surface-muted">{release.summary}</p>
          <ReleaseNoteList release={release} dense />
        </section>
      ))}
    </ScrollableRegion>

    <div className="flex flex-col-reverse gap-2 border-t border-hairline bg-surface-0/60 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
      <button
        type="button"
        onClick={onStartTour}
        className="pressable focus-ring inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-hairline-strong bg-surface-2 px-3.5 text-sm font-bold text-on-surface transition hover:bg-surface-bright"
      >
        <GraduationCap className="h-4 w-4" aria-hidden="true" />
        <span>Einführung &amp; Tour starten</span>
      </button>
      <Button
        variant="primary"
        onClick={onClose}
        className="px-4 font-black"
      >
        <span>Schließen</span>
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  </Dialog>
);
