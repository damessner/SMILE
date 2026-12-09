import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  ChevronLeft,
  X,
  MousePointerClick,
} from 'lucide-react';
import { User } from '../types';
import { isTabVisible, type AppTab } from '../app/types';
import { isSchoolLeadershipUser } from '../app/helpers';
import { Meter, useDialogA11y } from './ui';

interface OnboardingTourProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User | null;
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
}

interface TourStep {
  targetSelectors?: string[];
  requiredTab?: AppTab;
  badge: string;
  badgeColor: string;
  title: string;
  subtitle: string;
  description: string;
  pointerText?: string;
  highlights: Array<{
    icon: string;
    title: string;
    text: string;
    border: string;
  }>;
}

const TOUR_TITLE_ID = 'onboarding-tour-title';

/**
 * Persist the "tour seen" flags.
 *
 * Web Storage can throw rather than merely be absent: Safari's private mode and
 * browsers with site data disabled raise on `setItem`, and iOS in-app browsers do
 * the same. The writes used to sit directly in `handleFinish`, so that exception
 * escaped the click/Escape handler before `onClose()` ran and the tour could not
 * be dismissed at all. Losing the flags only means the tour appears once more on
 * the next visit; failing to close it traps the teacher behind the overlay.
 */
function rememberTourSeen(username: string | undefined): void {
  try {
    if (username) {
      localStorage.setItem(`smile_tour_seen_${username.toLowerCase()}`, 'true');
    }
    localStorage.setItem('smile_onboarding_seen', 'true');
  } catch {
    // Storage unavailable: the in-session close below is what matters.
  }
}

function isElementVisible(el: Element): DOMRect | null {
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return null;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    return rect;
  }
  return null;
}

function resolveVisibleTargetRect(selectors?: string[]): DOMRect | null {
  if (!selectors || selectors.length === 0) return null;

  for (const selector of selectors) {
    const candidates = document.querySelectorAll(selector);
    for (const el of Array.from(candidates)) {
      if (!isElementVisible(el)) continue;
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      const measured = isElementVisible(el);
      if (measured) {
        return measured;
      }
    }
  }

  return null;
}

function buildTourSteps(showBewertung: boolean, isLeadership: boolean): TourStep[] {
  const navHighlights: TourStep['highlights'] = [
    {
      icon: '📅',
      title: 'Schulalltag',
      text: 'Schnelles Feedback im Klassenzimmer mit Verhaltenskarten (Grün, Gelb, Rot) und Time-Out.',
      border: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    },
    {
      icon: '🕒',
      title: 'Lernwerkstatt',
      text: 'Übersicht aller Schüler im Time-Out oder Cool-Down mit Arbeitsauftrag und Rückkehrstatus.',
      border: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
    },
  ];

  if (showBewertung) {
    navHighlights.push({
      icon: '📋',
      title: 'Einstufung',
      text: 'Beobachtungsraster & Vorbereitung der Einstufungen für die Notenkonferenz.',
      border: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    });
  }

  navHighlights.push({
    icon: '📊',
    title: 'Statistik',
    text: 'Schulweite Übersicht und statistische Verteilung der Entwicklungsstufen.',
    border: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300',
  });

  const steps: TourStep[] = [
    {
      targetSelectors: ['[data-tour="welcome-logo"]'],
      requiredTab: 'schulalltag',
      badge: 'Willkommen 🌟',
      badgeColor: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
      title: 'Willkommen bei SMILE!',
      subtitle: 'Schüler-Miteinander & Individuelle Leistungs-Entwicklung',
      pointerText: '👋 Herzlich willkommen im SMILE-System!',
      description:
        'SMILE ist das moderne Begleitsystem für unsere Schule. Es verbindet direktes Verhaltens-Feedback im Unterricht mit einer stärkenorientierten Einstufung in 3 Entwicklungsstufen:',
      highlights: [
        {
          icon: '🔴',
          title: 'Lehrling',
          text: 'Benötigt gezielte Hilfestellung, klare Leitplanken und strukturierte Begleitung im Lernalltag.',
          border: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
        },
        {
          icon: '🔵',
          title: 'Geselle',
          text: 'Erfüllt die schulischen und sozialen Regelerwartungen zuverlässig, selbstständig und pflichtbewusst.',
          border: 'border-blue-500/30 bg-blue-500/10 text-blue-300',
        },
        {
          icon: '🟡',
          title: 'Meister',
          text: 'Zeigt herausragende Eigeninitiative, Vorbildwirkung, soziale Reife und hohe Selbstständigkeit.',
          border: 'border-amber-400/30 bg-amber-400/10 text-amber-300',
        },
      ],
    },
    {
      targetSelectors: ['[data-tour="nav-tabs"]', '[data-tour="mobile-nav"]'],
      requiredTab: 'schulalltag',
      badge: 'Navigation 🧭',
      badgeColor: 'bg-sky-500/20 text-sky-300 border-sky-500/30',
      title: showBewertung
        ? 'Die 4 Hauptbereiche von SMILE'
        : 'Die 3 Hauptbereiche von SMILE',
      subtitle: 'Hier wechseln Sie schnell zwischen den Modulen',
      pointerText: '👆 Hier tippen, um den Bereich zu wechseln',
      description: 'Über diese Menüleiste navigieren Sie durch die aktiven Kernbereiche der Schule:',
      highlights: navHighlights,
    },
    {
      targetSelectors: ['[data-tour="class-selector"]'],
      requiredTab: 'schulalltag',
      badge: 'Klassen & LW 🏫',
      badgeColor: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30',
      title: 'Klassen & Lernwerkstatt (LW)',
      subtitle: 'Automatischer Stundenplan-Abgleich',
      pointerText: '👆 Hier Klasse oder Lernwerkstatt auswählen',
      description:
        'SMILE erkennt anhand Ihres aktuellen Stundenplans automatisch die richtige Klasse. Sie können Klassen auch manuell auswählen:',
      highlights: [
        {
          icon: '⏰',
          title: 'Live-Stundenplan-Erkennung',
          text: 'Die aktuelle Unterrichtsstunde und Klasse werden automatisch hervorgehoben.',
          border: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
        },
        {
          icon: '🏫',
          title: 'Klassen-Schnellwahl',
          text: 'Mit einem Klick auf die Buttons wechseln Sie sofort in die gewünschte Schulklasse.',
          border: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
        },
        {
          icon: '🕒',
          title: 'Lernwerkstatt (LW)',
          text: 'Zeigt alle Schüler, die sich aktuell im Time-Out-Raum befinden, mit Arbeitsauftrag.',
          border: 'border-purple-500/30 bg-purple-500/10 text-purple-300',
        },
      ],
    },
    {
      targetSelectors: ['[data-tour="card-actions"]', '[data-tour="pupil-row"]'],
      requiredTab: 'schulalltag',
      badge: 'Sofort-Feedback 🟢🟡🔴',
      badgeColor: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
      title: 'Verhaltenskarten im Unterricht',
      subtitle: 'Lob, Verwarnung, Time-Out & Cool-Down mit 1 Klick',
      pointerText: '👉 Hier Verhaltenskarten vergeben oder Schüler anklicken',
      description: 'In der Schülerliste können Sie direkt während der Stunde Karten vergeben:',
      highlights: [
        {
          icon: '★',
          title: 'Grüne Karte (Lob & Pluspunkte)',
          text: 'Für besonderes Engagement, Hilfsbereitschaft oder tolle Mitarbeit.',
          border: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
        },
        {
          icon: '▲',
          title: 'Gelbe Karte (Verwarnung)',
          text: 'Bei Regelverstößen. Ab 2 Gelben Karten schlägt das System Alarm beim Klassenvorstand; ab 3, 6, 9 aktiven Gelben gibt es zusätzlich einen Rangverlust.',
          border: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
        },
        {
          icon: '●',
          title: 'Rote Karte & Time-Out',
          text: 'Die Rote Karte kostet sofort einen Rang. Ein Time-Out ist eine zusätzliche Konsequenz und erzeugt keine Rote Karte.',
          border: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
        },
        {
          icon: '❄',
          title: 'Cool-Down (Lernwerkstatt)',
          text: 'Auszeit zur Beruhigung ohne Rote Karte, ohne Rangverlust und ohne Eskalation. Eine Notiz ist optional.',
          border: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
        },
      ],
    },
  ];

  if (showBewertung) {
    steps.push({
      targetSelectors: ['[data-tour="rating-classes"]', '[data-tour="class-selector"]'],
      requiredTab: 'bewertung',
      badge: 'Bewertung 📋',
      badgeColor: 'bg-amber-500/20 text-amber-300 border-amber-500/30',
      title: 'Einstufung für die Konferenz',
      subtitle: 'Hauptfächer (D, M, E) & Nicht-Hauptfächer',
      pointerText: '👇 Hier Klasse für die Einstufung wählen',
      description: 'Im Reiter „Einstufung“ erfassen Sie Ihre Bewertungen für die Notenkonferenz:',
      highlights: [
        {
          icon: '👑',
          title: 'Hauptfächer (Deutsch, Mathe, Englisch)',
          text: 'Füllen das standardmäßige 18-Kriterien-Raster mit Smileys aus oder nutzen die praktischen Sofort-Rang-Buttons (Lehrling, Geselle, Meister).',
          border: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
        },
        {
          icon: '💡',
          title: 'Nicht-Hauptfächer (Nebenfächer)',
          text: 'Sie können für jeden Schüler ein optionales Rang-Voting für die Konferenz abgeben und bei Bedarf den Bogen für eigene Aufzeichnungen öffnen.',
          border: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
        },
        {
          icon: '📄',
          title: 'KEL-Bericht & Export',
          text: 'Druckfertige Übersichten für Elternsprechtage mit einem Klick als PDF erstellen.',
          border: 'border-purple-500/30 bg-purple-500/10 text-purple-300',
        },
      ],
    });
  }

  if (isLeadership) {
    steps.push({
      targetSelectors: ['[data-tour="conference-button"]', '[data-tour="user-menu-button"]'],
      requiredTab: 'schulalltag',
      badge: 'Konferenz ⚖️',
      badgeColor: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30',
      title: 'Notenkonferenz & Beschluss',
      subtitle: 'Alle Lehrer-Stimmen im Überblick',
      pointerText: '👆 Schulleitung: Konferenz-Modus öffnen',
      description: 'In der Klassenkonferenz laufen alle Fächer transparent zusammen:',
      highlights: [
        {
          icon: '📊',
          title: 'Abstimmung & Lehrer-Voten',
          text: 'Alle abgegebenen Bewertungen und Rang-Voten der Fachlehrkräfte sind übersichtlich aggregiert sichtbar.',
          border: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-300',
        },
        {
          icon: '🔒',
          title: 'Sperre & Konferenz-Modus',
          text: 'Die Schulleitung (SLC, MED) moderiert die Konferenz auf Großleinwand und fixiert die Beschlüsse.',
          border: 'border-slate-700 bg-slate-800/80 text-slate-300',
        },
      ],
    });
  }

  steps.push({
    targetSelectors: ['[data-tour="help-button"]', '[data-tour="user-menu-button"]'],
    requiredTab: 'schulalltag',
    badge: 'Startklar! 🚀',
    badgeColor: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
    title: 'Sie sind startklar!',
    subtitle: 'Hilfe ist jederzeit griffbereit',
    pointerText: '👆 Hier Hilfe, Änderungen & Tour öffnen',
    description:
      'Alle Funktionen sind so gestaltet, dass sie Sie im Schulalltag entlasten und maximale Transparenz für Schüler und Eltern schaffen:',
    highlights: [
      {
        icon: '❓',
        title: 'Hilfe & Versionsverlauf (?)',
        text: 'Über das Fragezeichen (?) oben rechts — auf Mobilgeräten im Kontomenü — öffnen Sie jederzeit den Versionsverlauf und starten von dort diese Einführung erneut.',
        border: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
      },
      {
        icon: '⚡',
        title: 'Live-Synchronisierung',
        text: 'Alle Eingaben und Karten werden automatisch und sicher in Echtzeit gespeichert.',
        border: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
      },
    ],
  });

  return steps;
}

const OnboardingTourDialog: React.FC<Omit<OnboardingTourProps, 'isOpen'>> = ({
  onClose,
  currentUser,
  activeTab,
  setActiveTab,
}) => {
  const [currentStep, setCurrentStep] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const closingRef = useRef(false);

  const showBewertung = isTabVisible('bewertung');
  const isLeadership = isSchoolLeadershipUser(currentUser);

  const steps = useMemo(
    () => buildTourSteps(showBewertung, isLeadership),
    [showBewertung, isLeadership],
  );

  const safeStepIndex = Math.min(currentStep, Math.max(0, steps.length - 1));
  const step = steps[safeStepIndex]!;

  // Clamp step index if the filtered step list shrinks while open
  useEffect(() => {
    if (currentStep !== safeStepIndex) {
      setCurrentStep(safeStepIndex);
    }
  }, [currentStep, safeStepIndex]);

  const handleFinish = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    rememberTourSeen(currentUser?.username);
    onClose();
  }, [currentUser?.username, onClose]);

  const { dialogRef, handleKeyDown: handleDialogKeyDown } = useDialogA11y({
    onClose: handleFinish,
    labelledBy: TOUR_TITLE_ID,
  });

  const handleDialogContainerKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'ArrowRight' && safeStepIndex < steps.length - 1) {
        event.preventDefault();
        setCurrentStep(safeStepIndex + 1);
        return;
      }
      if (event.key === 'ArrowLeft' && safeStepIndex > 0) {
        event.preventDefault();
        setCurrentStep(safeStepIndex - 1);
        return;
      }
      handleDialogKeyDown(event);
    },
    [handleDialogKeyDown, safeStepIndex, steps.length],
  );

  // Tab switching and element measurement
  useEffect(() => {
    if (step.requiredTab && activeTab !== step.requiredTab) {
      setActiveTab(step.requiredTab);
    }

    const updatePosition = () => {
      setTargetRect(resolveVisibleTargetRect(step.targetSelectors));
    };

    if (!step.requiredTab || activeTab === step.requiredTab) {
      updatePosition();
    }

    const timer = setTimeout(updatePosition, 140);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [step, activeTab, setActiveTab]);

  // Global keyboard shortcuts (including window-level Escape and arrow navigation)
  useEffect(() => {
    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') {
        handleFinish();
      } else if (e.key === 'ArrowRight' && safeStepIndex < steps.length - 1) {
        setCurrentStep(safeStepIndex + 1);
      } else if (e.key === 'ArrowLeft' && safeStepIndex > 0) {
        setCurrentStep(safeStepIndex - 1);
      }
    };
    window.addEventListener('keydown', handleWindowKeyDown);
    return () => window.removeEventListener('keydown', handleWindowKeyDown);
  }, [handleFinish, safeStepIndex, steps.length]);

  // Calculate spotlight cutout clamped within viewport bounds
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const pad = 8;
  const edgeMargin = 4;

  const cutout = (() => {
    if (!targetRect || targetRect.width <= 0 || targetRect.height <= 0) {
      return null;
    }
    const left = Math.max(edgeMargin, targetRect.left - pad);
    const top = Math.max(edgeMargin, targetRect.top - pad);
    const right = Math.min(vw - edgeMargin, targetRect.right + pad);
    const bottom = Math.min(vh - edgeMargin, targetRect.bottom + pad);
    const width = right - left;
    const height = bottom - top;
    if (width <= 0 || height <= 0) {
      return null;
    }
    return { top, left, width, height };
  })();

  const cardWidth = Math.min(520, vw - 32);
  const cardEstimatedHeight = 440;

  let placement: 'top' | 'bottom' | 'center' = 'center';
  let cardContainerStyle: React.CSSProperties | undefined;

  if (cutout) {
    const spaceBelow = vh - (cutout.top + cutout.height);
    const spaceAbove = cutout.top;
    const cardGap = step.pointerText ? 52 : 16;
    const cardLeft = Math.max(
      16,
      Math.min(vw - cardWidth - 16, cutout.left + cutout.width / 2 - cardWidth / 2),
    );

    if (spaceBelow >= 360) {
      placement = 'bottom';
      cardContainerStyle = {
        top: `${cutout.top + cutout.height + cardGap}px`,
        left: `${cardLeft}px`,
        width: `${cardWidth}px`,
        maxWidth: 'calc(100vw - 32px)',
        maxHeight: `${Math.max(240, spaceBelow - cardGap - 16)}px`,
      };
    } else if (spaceAbove >= 360) {
      placement = 'top';
      cardContainerStyle = {
        bottom: `${vh - cutout.top + cardGap}px`,
        left: `${cardLeft}px`,
        width: `${cardWidth}px`,
        maxWidth: 'calc(100vw - 32px)',
        maxHeight: `${Math.max(240, spaceAbove - cardGap - 16)}px`,
      };
    } else {
      placement = 'center';
      const cardTop = Math.max(
        16,
        Math.min(vh - cardEstimatedHeight - 16, vh / 2 - cardEstimatedHeight / 2),
      );
      cardContainerStyle = {
        top: `${cardTop}px`,
        left: `${cardLeft}px`,
        width: `${cardWidth}px`,
        maxWidth: 'calc(100vw - 32px)',
      };
    }
  }

  return (
    <div className="fixed inset-0 z-50 animate-fade-in">
      {/* 1. Backdrop or Spotlight Cutout */}
      {cutout ? (
        <>
          {/* Spotlight highlight box with box-shadow dark overlay */}
          <div
            className="tour-spot fixed z-50 pointer-events-none transition-all duration-300 ease-out rounded-2xl border-2 border-amber-400 ring-4 ring-amber-400/40"
            style={{
              '--spot-top': `${cutout.top}px`,
              '--spot-left': `${cutout.left}px`,
              '--spot-w': `${cutout.width}px`,
              '--spot-h': `${cutout.height}px`,
            } as React.CSSProperties}
          >
            {/* Visual Pointer Arrow & Badge anchored on the highlight box */}
            {step.pointerText && (
              <div
                className={`absolute pointer-events-none flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-400 text-slate-950 font-black text-sm shadow-2xl shadow-amber-400/50 max-w-[calc(100vw-32px)] truncate animate-bounce z-50 ${
                  placement === 'bottom'
                    ? '-bottom-10 left-1/2 -translate-x-1/2'
                    : placement === 'top'
                    ? '-top-10 left-1/2 -translate-x-1/2'
                    : '-bottom-10 left-1/2 -translate-x-1/2'
                }`}
              >
                <span className="text-sm shrink-0">
                  {placement === 'bottom' ? '👇' : placement === 'top' ? '👆' : '👉'}
                </span>
                <span className="truncate">{step.pointerText}</span>
              </div>
            )}
          </div>
        </>
      ) : (
        /* Full Backdrop when no element is highlighted */
        <div className="fixed inset-0 scrim backdrop-blur-md" />
      )}

      {/* 2. Floating Step Card */}
      <div
        className={`fixed z-50 flex flex-col ${
          cutout ? '' : 'inset-0 items-center justify-center p-4'
        }`}
        style={cardContainerStyle}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={TOUR_TITLE_ID}
          tabIndex={-1}
          onKeyDown={handleDialogContainerKeyDown}
          className="relative w-full max-w-xl bg-slate-900 border border-slate-700/80 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh] outline-none"
        >
          {/* Directional Arrow Nub on Card pointing towards highlight box */}
          {cutout && placement === 'bottom' && (
            <div className="absolute -top-2 left-1/2 -translate-x-1/2 w-0 h-0 border-x-8 border-x-transparent border-b-8 border-b-slate-800" />
          )}
          {cutout && placement === 'top' && (
            <div className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-0 h-0 border-x-8 border-x-transparent border-t-8 border-t-slate-800" />
          )}

          {/* Header Bar */}
          <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-slate-950/60 shrink-0">
            <div className="flex items-center gap-2.5">
              <div className="rounded-lg bg-white/95 px-2 py-1 border border-slate-200/60 shadow-sm flex items-center justify-center">
                <img src="/smile-logo.svg" alt="SMILE" className="h-4 w-auto" />
              </div>
              <div>
                <span
                  id={TOUR_TITLE_ID}
                  className="text-sm font-bold text-slate-400 block leading-none"
                >
                  SMILE Tour & Hilfestellung
                </span>
                <span className="text-sm font-bold text-slate-100">
                  Schritt {safeStepIndex + 1} von {steps.length}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={handleFinish}
              title="Tour schließen"
              aria-label="Tour schließen"
              className="focus-ring p-1.5 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Progress Bar */}
          <div className="w-full h-1 bg-slate-800 shrink-0">
            <Meter
              className="h-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-300"
              value={((safeStepIndex + 1) / steps.length) * 100}
            />
          </div>

          {/* Content Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {/* Badge & Title */}
            <div>
              <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                <span
                  className={`inline-block px-3 py-1 rounded-xl text-sm font-bold border ${step.badgeColor}`}
                >
                  {step.badge}
                </span>
                {cutout && (
                  <span className="px-2 py-0.5 rounded-lg bg-amber-400/20 text-amber-300 border border-amber-400/30 text-2xs font-bold flex items-center gap-1 animate-pulse">
                    <MousePointerClick className="w-3 h-3" />
                    <span>Hervorgehobener Bereich</span>
                  </span>
                )}
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-50 tracking-tight leading-tight">
                {step.title}
              </h2>
              <p className="text-sm font-semibold text-amber-400 mt-0.5">{step.subtitle}</p>
            </div>

            <p className="text-sm sm:text-sm text-slate-300 leading-relaxed">{step.description}</p>

            {/* Highlights */}
            <div className="space-y-2.5 pt-0.5">
              {step.highlights.map((h, i) => (
                <div
                  key={i}
                  className={`p-3 rounded-2xl border transition flex items-start gap-3 ${h.border}`}
                >
                  <div className="text-lg flex-shrink-0 mt-0.5">{h.icon}</div>
                  <div>
                    <h3 className="text-sm sm:text-sm font-bold text-slate-100">{h.title}</h3>
                    <p className="text-sm text-slate-300/90 mt-0.5 leading-relaxed">{h.text}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Footer Navigation Bar */}
          <div className="flex items-center justify-between px-5 py-3.5 border-t border-slate-800 bg-slate-950/70 shrink-0">
            {/* Step Dots */}
            <div className="flex items-center gap-1.5">
              {steps.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setCurrentStep(i)}
                  aria-label={`Gehe zu Schritt ${i + 1}`}
                  className={`focus-ring h-2 rounded-full transition-all ${
                    i === safeStepIndex ? 'w-6 bg-amber-400' : 'w-2 bg-slate-700 hover:bg-slate-600'
                  }`}
                />
              ))}
            </div>

            {/* Action Buttons */}
            <div className="flex items-center gap-2">
              {safeStepIndex > 0 && (
                <button
                  type="button"
                  onClick={() => setCurrentStep(safeStepIndex - 1)}
                  className="focus-ring px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-slate-100 font-bold text-sm flex items-center gap-1 transition"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Zurück</span>
                </button>
              )}

              {safeStepIndex < steps.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setCurrentStep(safeStepIndex + 1)}
                  className="focus-ring px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm flex items-center gap-1.5 shadow-md shadow-amber-500/20 transition active:scale-95"
                >
                  <span>Weiter</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleFinish}
                  className="focus-ring px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm flex items-center gap-1.5 shadow-md shadow-emerald-500/20 transition active:scale-95"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>SMILE starten</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const OnboardingTour: React.FC<OnboardingTourProps> = ({
  isOpen,
  onClose,
  currentUser,
  activeTab,
  setActiveTab,
}) => {
  if (!isOpen) return null;

  return (
    <OnboardingTourDialog
      onClose={onClose}
      currentUser={currentUser}
      activeTab={activeTab}
      setActiveTab={setActiveTab}
    />
  );
};
