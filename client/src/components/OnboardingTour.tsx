import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  ClipboardList,
  Clock,
  FileText,
  HelpCircle,
  Lock,
  Scale,
  Snowflake,
  Sparkles,
  Star,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { User } from '../types';
import { isTabVisible, type AppTab } from '../app/types';
import { isSchoolLeadershipUser } from '../app/helpers';
import { markOnboardingTourSeen } from '../lib/onboarding';
import { Button, IconButton, Meter, useDialogA11y } from './ui';

export interface OnboardingTourProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User | null;
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  schulalltagView?: 'class' | 'lw' | 'all';
  setSchulalltagView?: (view: 'class' | 'lw' | 'all') => void;
  canAccessConference?: boolean;
}

type HighlightTone = 'positive' | 'info' | 'accent' | 'critical';

interface TourHighlight {
  icon: LucideIcon;
  title: string;
  text: string;
  tone: HighlightTone;
}

interface TourStep {
  id: string;
  targetSelectors?: string[];
  requiredTab?: AppTab;
  requiredSchulalltagView?: 'class' | 'lw';
  title: string;
  subtitle: string;
  description?: string;
  pointerText?: string;
  highlights: TourHighlight[];
}

const TONE_STYLES: Record<HighlightTone, string> = {
  positive: 'bg-positive/15 border-positive/30 text-positive',
  info: 'bg-info/15 border-info/30 text-info',
  accent: 'bg-accent-dim/15 border-accent-dim/35 text-accent',
  critical: 'bg-critical/15 border-critical/30 text-critical-soft',
};

function buildTourSteps(options: {
  bewertungVisible: boolean;
  canAccessConference: boolean;
}): TourStep[] {
  const { bewertungVisible, canAccessConference } = options;

  const navHighlights: TourHighlight[] = [
    {
      icon: Calendar,
      title: 'Schulalltag',
      text: 'Verhaltenskarten (Grün, Gelb, Rot, Cool-Down) direkt in der Klasse vergeben.',
      tone: 'positive',
    },
    {
      icon: Clock,
      title: 'Lernwerkstatt',
      text: 'Aktive Time-Outs und Arbeitsaufträge im Überblick behalten.',
      tone: 'info',
    },
  ];

  if (bewertungVisible) {
    navHighlights.push({
      icon: ClipboardList,
      title: 'Einstufung',
      text: 'Beobachtungsraster & Vorbereitung der Einstufungen für die Notenkonferenz.',
      tone: 'accent',
    });
  }

  navHighlights.push({
    icon: BarChart3,
    title: 'Statistik',
    text: 'Entwicklungsstufen und Kartenverteilung der Schule einsehen.',
    tone: 'info',
  });

  const steps: TourStep[] = [
    {
      id: 'welcome',
      targetSelectors: ['[data-tour="welcome-logo"]'],
      requiredTab: 'schulalltag',
      requiredSchulalltagView: 'class',
      title: 'Willkommen bei SMILE!',
      subtitle: 'Schüler-Miteinander & Individuelle Leistungs-Entwicklung',
      pointerText: 'Herzlich willkommen im SMILE-System',
      description:
        'SMILE verbindet direktes Verhaltens-Feedback im Unterricht mit einer stärkenorientierten Begleitung in 3 Entwicklungsstufen:',
      highlights: [
        {
          icon: CircleDot,
          title: 'Lehrling',
          text: 'Benötigt gezielte Hilfestellung, klare Leitplanken und strukturierte Begleitung im Lernalltag.',
          tone: 'critical',
        },
        {
          icon: Users,
          title: 'Geselle',
          text: 'Erfüllt die schulischen und sozialen Regelerwartungen zuverlässig, selbstständig und pflichtbewusst.',
          tone: 'info',
        },
        {
          icon: Award,
          title: 'Meister',
          text: 'Zeigt herausragende Eigeninitiative, Vorbildwirkung, soziale Reife und hohe Selbstständigkeit.',
          tone: 'accent',
        },
      ],
    },
    {
      id: 'navigation',
      targetSelectors: ['[data-tour="nav-tabs"]', '[data-tour="mobile-nav-tabs"]'],
      requiredTab: 'schulalltag',
      requiredSchulalltagView: 'class',
      title: `Die ${navHighlights.length} aktiven Bereiche von SMILE`,
      subtitle: 'Schneller Wechsel im Unterricht',
      pointerText: 'Hier zwischen den aktiven Bereichen wechseln',
      highlights: navHighlights,
    },
    {
      id: 'classes',
      targetSelectors: ['[data-tour="class-selector"]'],
      requiredTab: 'schulalltag',
      requiredSchulalltagView: 'class',
      title: 'Klassen-Schnellwahl & Stundenplan',
      subtitle: 'Automatischer Stundenplan-Abgleich',
      pointerText: 'Hier schnell zwischen Klassen wechseln',
      description:
        'SMILE erkennt anhand Ihres aktuellen Stundenplans automatisch die richtige Klasse. Sie können jederzeit manuell wechseln:',
      highlights: [
        {
          icon: Clock,
          title: 'Live-Stundenplan-Erkennung',
          text: 'Die aktuelle Unterrichtsstunde und Klasse werden automatisch hervorgehoben.',
          tone: 'accent',
        },
        {
          icon: Users,
          title: 'Klassen-Schnellwahl',
          text: 'Mit einem Klick auf die Klassen-Buttons wechseln Sie sofort in die gewünschte Schulklasse.',
          tone: 'info',
        },
      ],
    },
    {
      id: 'lernwerkstatt',
      targetSelectors: [
        '[data-tour="nav-lw"]',
        '[data-tour="mobile-nav-lw"]',
        '[data-tour="nav-tabs"]',
        '[data-tour="mobile-nav-tabs"]',
      ],
      requiredTab: 'schulalltag',
      requiredSchulalltagView: 'lw',
      title: 'Lernwerkstatt (LW)',
      subtitle: 'Time-Out & Cool-Down live im Überblick',
      pointerText: 'Hier die Lernwerkstatt öffnen',
      description:
        'In der Lernwerkstatt behalten Sie alle Schüler*innen im Blick, die sich aktuell im Time-Out oder Cool-Down befinden:',
      highlights: [
        {
          icon: Clock,
          title: 'Aktive Time-Outs & Arbeitsaufträge',
          text: 'Zeigt alle Schüler*innen im Time-Out-Raum samt hinterlegtem Arbeitsauftrag in Echtzeit.',
          tone: 'info',
        },
        {
          icon: Snowflake,
          title: 'Cool-Down ohne Eskalation',
          text: 'Auszeit zur Beruhigung ohne Rote Karte, ohne Rangverlust und mit optionaler Notiz.',
          tone: 'positive',
        },
      ],
    },
    {
      id: 'cards',
      targetSelectors: ['[data-tour="card-actions"]', '[data-tour="pupil-row"]'],
      requiredTab: 'schulalltag',
      requiredSchulalltagView: 'class',
      title: 'Verhaltenskarten im Unterricht',
      subtitle: 'Lob, Verwarnung, Time-Out & Cool-Down mit 1 Klick',
      pointerText: 'Hier Verhaltenskarten vergeben',
      highlights: [
        {
          icon: Star,
          title: 'Grüne Karte (Lob & Pluspunkte)',
          text: 'Für besonderes Engagement, Hilfsbereitschaft oder tolle Mitarbeit.',
          tone: 'positive',
        },
        {
          icon: AlertTriangle,
          title: 'Gelbe Karte (Verwarnung)',
          text: 'Ab 2 Gelben Karten erfolgt ein Hinweis an den Klassenvorstand; ab 3, 6, 9 aktiven Gelben gibt es einen Rangverlust.',
          tone: 'accent',
        },
        {
          icon: CircleDot,
          title: 'Rote Karte & Time-Out',
          text: 'Die Rote Karte kostet sofort einen Rang. Ein Time-Out ist eine zusätzliche Konsequenz ohne Rote Karte.',
          tone: 'critical',
        },
        {
          icon: Snowflake,
          title: 'Cool-Down (Lernwerkstatt)',
          text: 'Auszeit zur Beruhigung ohne Rote Karte, ohne Rangverlust und ohne Eskalation.',
          tone: 'info',
        },
      ],
    },
  ];

  if (bewertungVisible) {
    steps.push({
      id: 'bewertung',
      targetSelectors: ['[data-tour="rating-classes"]', '[data-tour="class-selector"]'],
      requiredTab: 'bewertung',
      title: 'Einstufung für die Konferenz',
      subtitle: 'Hauptfächer (D, M, E) & Nicht-Hauptfächer',
      pointerText: 'Hier Einstufung starten',
      highlights: [
        {
          icon: Award,
          title: 'Hauptfächer (Deutsch, Mathe, Englisch)',
          text: 'Nutzen das 18-Kriterien-Raster oder die Sofort-Rang-Buttons (Lehrling, Geselle, Meister).',
          tone: 'accent',
        },
        {
          icon: Sparkles,
          title: 'Nicht-Hauptfächer (Nebenfächer)',
          text: 'Optionales Rang-Voting für die Konferenz sowie Bogen für eigene Aufzeichnungen.',
          tone: 'info',
        },
        {
          icon: FileText,
          title: 'KEL-Bericht & Export',
          text: 'Druckfertige Übersichten für Elternsprechtage mit einem Klick als PDF erstellen.',
          tone: 'positive',
        },
      ],
    });
  }

  if (canAccessConference) {
    steps.push({
      id: 'conference',
      targetSelectors: ['[data-tour="conference-button"]', '[data-tour="account-menu-button"]'],
      requiredTab: 'schulalltag',
      requiredSchulalltagView: 'class',
      title: 'Notenkonferenz & Beschluss',
      subtitle: 'Alle Lehrer-Stimmen im Überblick',
      pointerText: 'Schulleitung: Konferenz-Modus öffnen',
      highlights: [
        {
          icon: Scale,
          title: 'Abstimmung & Lehrer-Voten',
          text: 'Alle abgegebenen Bewertungen und Rang-Voten der Fachlehrkräfte sind übersichtlich aggregiert.',
          tone: 'accent',
        },
        {
          icon: Lock,
          title: 'Sperre & Konferenz-Modus',
          text: 'Die Schulleitung moderiert die Konferenz im Vollbildmodus und fixiert die Beschlüsse.',
          tone: 'info',
        },
      ],
    });
  }

  steps.push({
    id: 'help',
    targetSelectors: ['[data-tour="help-button"]', '[data-tour="account-menu-button"]'],
    requiredTab: 'schulalltag',
    requiredSchulalltagView: 'class',
    title: 'Sie sind startklar!',
    subtitle: 'Hilfe & Tour sind jederzeit griffbereit',
    pointerText: 'Hier Hilfe, Versionsverlauf & Tour öffnen',
    highlights: [
      {
        icon: HelpCircle,
        title: 'Hilfe, Versionsverlauf & Konto-Menü',
        text: 'Über das Fragezeichen (?) oder Ihr Konto-Menü öffnen Sie jederzeit den Versionsverlauf und starten diese Einführung erneut.',
        tone: 'accent',
      },
      {
        icon: Zap,
        title: 'Live-Synchronisierung',
        text: 'Alle Eingaben und Karten werden automatisch und sicher in Echtzeit gespeichert.',
        tone: 'positive',
      },
    ],
  });

  return steps;
}

function isPositiveRect(rect: DOMRect | null | undefined): rect is DOMRect {
  return Boolean(rect && rect.width > 0 && rect.height > 0);
}

/**
 * Resolve the first visible target element from an ordered list of fallback
 * selectors. Elements collapsed by responsive CSS (`hidden`, `0x0` rect, or
 * `visibility: hidden`) are skipped so the tour never draws a zero-size box.
 */
function findVisibleTargetRect(selectors?: string[]): DOMRect | null {
  if (!selectors || selectors.length === 0) return null;
  for (const selector of selectors) {
    const candidates = document.querySelectorAll(selector);
    for (const el of Array.from(candidates)) {
      if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
      }
      const initialRect = el.getBoundingClientRect();
      if (!isPositiveRect(initialRect)) continue;
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      const measuredRect = el.getBoundingClientRect();
      if (isPositiveRect(measuredRect)) {
        return measuredRect;
      }
    }
  }
  return null;
}

export const OnboardingTour: React.FC<OnboardingTourProps> = ({
  isOpen,
  onClose,
  currentUser,
  activeTab,
  setActiveTab,
  schulalltagView,
  setSchulalltagView,
  canAccessConference,
}) => {
  const [currentStep, setCurrentStep] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);

  const bewertungVisible = isTabVisible('bewertung');
  const effectiveCanAccessConference = canAccessConference ?? isSchoolLeadershipUser(currentUser);

  const steps = useMemo(
    () =>
      buildTourSteps({
        bewertungVisible,
        canAccessConference: effectiveCanAccessConference,
      }),
    [bewertungVisible, effectiveCanAccessConference],
  );

  // Reset to step 1 whenever the tour opens (covers both mount and prop toggle).
  useEffect(() => {
    if (isOpen) {
      setCurrentStep(0);
    }
  }, [isOpen]);

  const safeStepIndex = Math.min(currentStep, Math.max(0, steps.length - 1));
  const step = steps[safeStepIndex]!;

  // Keep currentStep clamped if the filtered step list shrinks while open.
  useEffect(() => {
    if (currentStep !== safeStepIndex) {
      setCurrentStep(safeStepIndex);
    }
  }, [currentStep, safeStepIndex]);

  const handleFinish = useCallback(() => {
    if (!currentUser?.viewAs) {
      markOnboardingTourSeen(currentUser?.username);
    }
    onClose();
  }, [currentUser?.username, currentUser?.viewAs, onClose]);

  // Tab/sub-view switching and element measurement
  useEffect(() => {
    if (!isOpen) return;

    if (step.requiredTab && activeTab !== step.requiredTab) {
      setActiveTab(step.requiredTab);
    }
    if (
      step.requiredSchulalltagView &&
      setSchulalltagView &&
      schulalltagView !== step.requiredSchulalltagView
    ) {
      setSchulalltagView(step.requiredSchulalltagView);
    }

    const updatePosition = () => {
      setTargetRect(findVisibleTargetRect(step.targetSelectors));
    };

    updatePosition();
    const timer = setTimeout(updatePosition, 140);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [isOpen, step, activeTab, setActiveTab, schulalltagView, setSchulalltagView]);

  const { dialogRef, handleKeyDown: handleDialogKeyDown } = useDialogA11y({
    onClose: handleFinish,
    labelledBy: 'onboarding-tour-title',
    open: isOpen,
  });

  const prevButtonRef = useRef<HTMLButtonElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const finishButtonRef = useRef<HTMLButtonElement>(null);
  const pendingBoundaryFocusRef = useRef<'next' | 'finish' | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: safeStepIndex intentionally triggers boundary focus restoration after step transitions.
  useLayoutEffect(() => {
    if (!isOpen) return;
    const target = pendingBoundaryFocusRef.current;
    if (!target) return;
    pendingBoundaryFocusRef.current = null;
    if (target === 'next') {
      nextButtonRef.current?.focus();
    } else if (target === 'finish') {
      finishButtonRef.current?.focus();
    }
  }, [isOpen, safeStepIndex]);

  if (!isOpen) return null;

  const handlePrevStep = () => {
    if (safeStepIndex <= 0) return;
    const nextIndex = safeStepIndex - 1;
    if (
      nextIndex === 0 &&
      (document.activeElement === prevButtonRef.current || safeStepIndex === 1)
    ) {
      pendingBoundaryFocusRef.current = 'next';
    } else if (
      safeStepIndex === steps.length - 1 &&
      document.activeElement === finishButtonRef.current
    ) {
      pendingBoundaryFocusRef.current = 'next';
    }
    setCurrentStep(nextIndex);
  };

  const handleNextStep = () => {
    if (safeStepIndex >= steps.length - 1) return;
    const nextIndex = safeStepIndex + 1;
    if (nextIndex === steps.length - 1) {
      pendingBoundaryFocusRef.current = 'finish';
    }
    setCurrentStep(nextIndex);
  };

  const handleCardKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    handleDialogKeyDown(event);
    if (event.key === 'ArrowRight' && safeStepIndex < steps.length - 1) {
      const nextIndex = safeStepIndex + 1;
      if (nextIndex === steps.length - 1 && document.activeElement === nextButtonRef.current) {
        pendingBoundaryFocusRef.current = 'finish';
      }
      setCurrentStep(nextIndex);
    } else if (event.key === 'ArrowLeft' && safeStepIndex > 0) {
      const nextIndex = safeStepIndex - 1;
      if (nextIndex === 0 && document.activeElement === prevButtonRef.current) {
        pendingBoundaryFocusRef.current = 'next';
      } else if (
        safeStepIndex === steps.length - 1 &&
        document.activeElement === finishButtonRef.current
      ) {
        pendingBoundaryFocusRef.current = 'next';
      }
      setCurrentStep(nextIndex);
    }
  };
  // Calculate layout
  const pad = 8;
  const cutout = isPositiveRect(targetRect)
    ? {
        top: Math.max(0, targetRect.top - pad),
        left: Math.max(0, targetRect.left - pad),
        width: targetRect.width + pad * 2,
        height: targetRect.height + pad * 2,
      }
    : null;

  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const cardWidth = Math.min(520, vw - 32);
  const cardEstimatedHeight = Math.min(460, vh - 120);

  let placement: 'top' | 'bottom' | 'center' = 'center';
  let cardTop = 16;
  let cardLeft = 16;

  if (cutout) {
    const spaceBelow = vh - (cutout.top + cutout.height);
    const spaceAbove = cutout.top;

    cardLeft = Math.max(
      16,
      Math.min(vw - cardWidth - 16, cutout.left + cutout.width / 2 - cardWidth / 2),
    );

    if (spaceBelow >= 340) {
      cardTop = cutout.top + cutout.height + 44;
      placement = 'bottom';
    } else if (spaceAbove >= 340) {
      cardTop = Math.max(16, cutout.top - cardEstimatedHeight - 44);
      placement = 'top';
    } else {
      cardTop = Math.max(
        16,
        Math.min(vh - cardEstimatedHeight - 16, vh / 2 - cardEstimatedHeight / 2),
      );
      placement = 'center';
    }
  }

  // Keep pointer pill inside horizontal viewport bounds (important on 390px mobile)
  const cutoutCenterX = cutout ? cutout.left + cutout.width / 2 : vw / 2;
  const pointerHorizontalClass =
    cutoutCenterX > vw - 150
      ? 'right-0'
      : cutoutCenterX < 150
        ? 'left-0'
        : 'left-1/2 -translate-x-1/2';

  const tourContent = (
    <div className="fixed inset-0 z-50 animate-fade-in">
      {/* 1. Backdrop or Spotlight Cutout */}
      {cutout ? (
        <div
          data-testid="tour-spotlight"
          className="tour-spot fixed z-50 pointer-events-none transition-all duration-300 ease-out rounded-2xl border-2 border-accent-dim ring-4 ring-accent-dim/35"
          style={
            {
              '--spot-top': `${cutout.top}px`,
              '--spot-left': `${cutout.left}px`,
              '--spot-w': `${cutout.width}px`,
              '--spot-h': `${cutout.height}px`,
            } as React.CSSProperties
          }
        >
          {step.pointerText && (
            <div
              className={`absolute pointer-events-none px-3 py-1 rounded-full bg-accent-dim text-on-accent font-semibold text-2xs shadow-lg whitespace-nowrap max-w-[calc(100vw-32px)] truncate z-50 ${pointerHorizontalClass} ${
                placement === 'top' ? '-top-9' : '-bottom-9'
              }`}
            >
              {step.pointerText}
            </div>
          )}
        </div>
      ) : (
        <div
          data-testid="tour-centered-backdrop"
          className="fixed inset-0 scrim backdrop-blur-md"
        />
      )}

      {/* 2. Floating Step Card */}
      <div
        className={`fixed z-50 flex flex-col ${
          cutout ? 'tour-card' : 'inset-0 items-center justify-center p-4'
        }`}
        style={
          cutout
            ? ({
                '--card-top': `${cardTop}px`,
                '--card-left': `${cardLeft}px`,
                '--card-w': `${cardWidth}px`,
              } as React.CSSProperties)
            : undefined
        }
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="onboarding-tour-title"
          tabIndex={-1}
          onKeyDown={handleCardKeyDown}
          className="relative w-full max-w-[520px] bg-surface-2 border border-hairline-strong rounded-2xl shadow-xl overflow-visible flex flex-col max-h-[calc(100dvh-110px)]"
        >
          {/* Directional Pointer Nub on Card */}
          {cutout && placement === 'bottom' && (
            <div className="absolute -top-2 left-1/2 -translate-x-1/2 w-3.5 h-3.5 rotate-45 bg-surface-2 border-l border-t border-hairline-strong" />
          )}
          {cutout && placement === 'top' && (
            <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-3.5 h-3.5 rotate-45 bg-surface-1 border-r border-b border-hairline-strong" />
          )}

          {/* Header Row */}
          <div className="flex items-center justify-between gap-2 px-5 pt-4 pb-3 rounded-t-2xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="px-2 py-0.5 rounded-md bg-accent-dim/20 border border-accent-dim/40 text-2xs font-bold text-accent tracking-wide shrink-0">
                SMILE
              </span>
              <span className="text-sm font-medium text-on-surface-variant truncate">
                SMILE Tour &amp; Hilfestellung
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <span className="text-sm font-medium text-on-surface-variant tabular">
                Schritt {safeStepIndex + 1} von {steps.length}
              </span>
              <IconButton
                label="Tour schließen"
                tooltip
                size="sm"
                onClick={handleFinish}
                className="w-7 h-7 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-3"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </IconButton>
            </div>
          </div>

          {/* Thin Amber-to-Positive Progress Bar */}
          <div className="w-full h-1 bg-surface-highest overflow-hidden">
            <Meter
              className="h-full bg-linear-to-r from-accent-dim to-positive transition-all duration-300"
              value={((safeStepIndex + 1) / steps.length) * 100}
              label="Einführungstour Fortschritt"
              valueText={`Schritt ${safeStepIndex + 1} von ${steps.length}`}
            />
          </div>

          {/* Content Body */}
          <div className="flex-1 overflow-y-auto px-5 pt-4 pb-3">
            <h2
              id="onboarding-tour-title"
              className="text-lg sm:text-xl font-bold text-on-surface tracking-tight leading-snug"
            >
              {step.title}
            </h2>
            <p className="text-sm font-medium text-accent mt-0.5">{step.subtitle}</p>

            {step.description && (
              <p className="text-sm text-on-surface-variant leading-relaxed mt-2.5">
                {step.description}
              </p>
            )}

            {/* Horizontal Highlight Rows with 1px Dividers */}
            <div className="mt-3 divide-y divide-hairline">
              {step.highlights.map((h) => {
                const Icon = h.icon;
                return (
                  <div key={h.title} className="py-2.5 flex items-start gap-3">
                    <div
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${TONE_STYLES[h.tone]}`}
                    >
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-on-surface leading-snug">
                        {h.title}
                      </h3>
                      <p className="text-sm text-on-surface-variant mt-0.5 leading-relaxed">
                        {h.text}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Footer Navigation Bar */}
          <div className="flex items-center justify-between gap-3 px-5 py-3 bg-surface-1 border-t border-hairline rounded-b-2xl">
            {/* Progress Dots */}
            <nav
              className="flex items-center gap-0.5"
              aria-label={`Fortschritt: Schritt ${safeStepIndex + 1} von ${steps.length}`}
            >
              {steps.map((s, i) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setCurrentStep(i)}
                  aria-label={`Gehe zu Schritt ${i + 1}`}
                  className="group focus-ring min-w-6 min-h-6 inline-flex items-center justify-center rounded-full"
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 rounded-full transition-all ${
                      i === safeStepIndex
                        ? 'w-6 bg-accent-dim'
                        : 'w-1.5 bg-hairline-strong group-hover:bg-on-surface-variant'
                    }`}
                  />
                </button>
              ))}
            </nav>

            {/* Action Buttons */}
            <div className="flex items-center gap-2">
              {safeStepIndex > 0 && (
                <Button
                  ref={prevButtonRef}
                  variant="ghost"
                  size="sm"
                  onClick={handlePrevStep}
                  className="whitespace-nowrap gap-1"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  <span>Zurück</span>
                </Button>
              )}

              {safeStepIndex < steps.length - 1 ? (
                <Button
                  ref={nextButtonRef}
                  variant="primary"
                  size="sm"
                  onClick={handleNextStep}
                  className="whitespace-nowrap gap-1"
                >
                  <span>Weiter</span>
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </Button>
              ) : (
                <Button
                  ref={finishButtonRef}
                  variant="success"
                  size="sm"
                  onClick={handleFinish}
                  className="whitespace-nowrap gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                  <span>SMILE starten</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(tourContent, document.body) : tourContent;
};
