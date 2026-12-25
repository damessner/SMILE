import {
  Users,
  Download,
  LogOut,
  BarChart3,
  ClipboardList,
  Scale,
  Calendar,
  FileText,
  Clock,
  HelpCircle,
  GraduationCap,
  KeyRound,
  RotateCcw,
  Mail,
  BookOpen,
  ChevronDown,
  RefreshCw,
  Tag,
  User as UserIcon,
  Sun,
  Moon,
} from 'lucide-react';
import type { SchoolClass, User } from '../../types';
import { SCHOOL_NAME } from '../../lib/school';
import { ThemeToggle, useTheme } from '../../components/ThemeToggle';
import { useMenuA11y } from '../../components/ui/useMenuA11y';
import { withViewTransition } from '../../lib/viewTransition';
import type { AppModals } from '../hooks/useAppModals';
import { isTabVisible, type AppTab } from '../types';

export interface AppHeaderProps {
  currentUser: User;
  currentClass: SchoolClass | null;
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  schulalltagView?: 'class' | 'lw' | 'all';
  onSelectSchulalltagView?: (view: 'class' | 'lw' | 'all') => void;
  lwActiveCount?: number;
  showAllModules: boolean;
  toggleAllModules: () => void;
  isConnected: boolean;
  connectionError: string | null;
  isOnline?: boolean;
  queuedCount?: number;
  isFlushingOutbox?: boolean;
  onReconnect?: () => void;
  canAccessConference: boolean;
  isSchoolLeadership: boolean;
  isAccountAdministrator: boolean;
  isSystemAdministrator: boolean;
  pendingTimeoutCount: number;
  webUntisFailedCount?: number;
  webUntisConnected?: boolean | null;
  modals: AppModals;
  onDownloadBackup: () => void;
  onLogout: () => void;
}

export function AppHeader({
  currentUser,
  currentClass,
  activeTab,
  setActiveTab,
  schulalltagView = 'class',
  onSelectSchulalltagView,
  lwActiveCount = 0,
  isConnected,
  connectionError,
  isOnline = true,
  queuedCount = 0,
  isFlushingOutbox = false,
  onReconnect,
  canAccessConference,
  isSchoolLeadership,
  isAccountAdministrator,
  isSystemAdministrator,
  pendingTimeoutCount,
  webUntisFailedCount = 0,
  webUntisConnected = null,
  modals,
  onDownloadBackup,
  onLogout,
}: AppHeaderProps) {
  const {
    setConferenceModalOpen,
    setPupilManagerOpen,
    setAllClassesExportOpen,
    setAdminAccountsOpen,
    setAdminRestoreOpen,
    setTimeoutEscalationOpen,
    setOnboardingOpen,
    setReleaseHistoryOpen,
    setNotificationSettingsOpen,
    setBehaviorTagManagerOpen,
    setWebUntisConnectOpen,
  } = modals;
  const showWebUntisMenuItem = currentUser.role !== 'pupil' && !currentUser.viewAs;
  const showMissingRecoveryBadge =
    currentUser.role !== 'admin' && !currentUser.hasRecoveryEmail && !currentUser.email?.trim();
  const isHeadmaster = isSchoolLeadership;
  const { theme, toggle } = useTheme();
  const hasMobileEscalationBadge = isSchoolLeadership && pendingTimeoutCount > 0;
  const avatarAriaLabel = hasMobileEscalationBadge
    ? `Konto und Werkzeuge (${pendingTimeoutCount} ${pendingTimeoutCount === 1 ? 'offene Time-Out-Eskalation' : 'offene Time-Out-Eskalationen'})`
    : 'Konto und Werkzeuge';
  const {
    isOpen: menuOpen,
    closeMenu,
    menuId,
    containerRef: menuContainerRef,
    triggerRef: menuTriggerRef,
    menuRef,
    handleTriggerClick,
    handleTriggerKeyDown,
    handleMenuKeyDown,
  } = useMenuA11y();

  const userShort =
    currentUser.teacher?.shortName ||
    currentUser.teacher?.fullName?.split(' ').map((w) => w[0]).join('').slice(0, 3) ||
    currentUser.username;

  const navigateModule = (tab: AppTab, subView?: 'class' | 'lw') => {
    withViewTransition(() => {
      if (tab === 'schulalltag' && subView) {
        onSelectSchulalltagView?.(subView);
      } else if (tab === 'schulalltag' && schulalltagView === 'lw') {
        onSelectSchulalltagView?.('class');
      }
      setActiveTab(tab);
    });
  };

  return (
    <header className="material-bar relative z-40 safe-top px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-3">
      {/* Left: Brand pill with school name — class switching lives in the ClassNavBar below */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <div
          data-tour="welcome-logo"
          className="inline-flex items-center gap-2 rounded-full bg-surface-2 border border-hairline pl-1.5 pr-3 py-1 shadow-sm shrink-0"
        >
          <span className="inline-flex items-center rounded-full bg-white/95 px-2 py-1">
            <img src="/smile-logo.svg" alt="SMILE" className="h-4 w-auto" />
          </span>
          <span className="font-extrabold tracking-tight text-on-surface text-sm">SMILE</span>
          <span className="text-on-surface-variant text-sm font-medium hidden sm:inline">
            · {SCHOOL_NAME}
          </span>
        </div>
      </div>

      {/* Center: Desktop / Tablet Segmented Navigation (5 real SMILE modules) */}
      <nav
        aria-label="Hauptnavigation"
        data-tour="nav-tabs"
        className="hidden md:flex items-center justify-center min-w-0"
      >
        <div className="segmented shrink-0">
          <button
            type="button"
            onClick={() => navigateModule('schulalltag', 'class')}
            aria-current={activeTab === 'schulalltag' && schulalltagView !== 'lw' ? 'true' : undefined}
            title="Schulalltag"
            className="segmented-item pressable focus-ring lg:px-3.5"
          >
            <Calendar className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Schulalltag</span>
          </button>

          <button
            type="button"
            data-tour="nav-lw"
            onClick={() => navigateModule('schulalltag', 'lw')}
            aria-current={activeTab === 'schulalltag' && schulalltagView === 'lw' ? 'true' : undefined}
            title="Lernwerkstatt (LW)"
            className="segmented-item pressable focus-ring lg:px-3.5"
          >
            <Clock className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Lernwerkstatt</span>
            {lwActiveCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-critical/25 text-critical-soft text-2xs font-bold tabular leading-none">
                {lwActiveCount}
              </span>
            )}
          </button>

          {isTabVisible('bewertung') && (
            <button
              type="button"
              onClick={() => navigateModule('bewertung')}
              aria-current={activeTab === 'bewertung' ? 'true' : undefined}
              title="Einstufung"
              className="segmented-item pressable focus-ring lg:px-3.5"
            >
              <ClipboardList className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Einstufung</span>
            </button>
          )}

          {isTabVisible('webuntis') && (
            <button
              type="button"
              onClick={() => navigateModule('webuntis')}
              aria-current={activeTab === 'webuntis' ? 'true' : undefined}
              title="WebUntis"
              className="segmented-item pressable focus-ring lg:px-3.5"
            >
              <BookOpen className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>WebUntis</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => navigateModule('statistics')}
            aria-current={activeTab === 'statistics' ? 'true' : undefined}
            title="Schulstatistik"
            className="segmented-item pressable focus-ring lg:px-3.5"
          >
            <BarChart3 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Statistik</span>
          </button>
        </div>
      </nav>

      {/* Right: LIVE Pill + Leadership Shortcuts + Theme + Help + User Avatar */}
      <div className="flex items-center justify-end gap-1.5 sm:gap-2 shrink-0">
        {/* Live Sync Status Button (clickable to reconnect or flush queued items) */}
        {(() => {
          const isFault = !isOnline || Boolean(connectionError);
          const hasQueued = queuedCount > 0;
          const label = isFault
            ? hasQueued
              ? `Störung · ${queuedCount} offen`
              : 'Störung'
            : hasQueued
            ? `Sync · ${queuedCount} offen`
            : isConnected
            ? 'Live'
            : 'Sync';
          const title = !isOnline
            ? 'Offline – tippen zum erneuten Verbinden'
            : connectionError
            ? `${connectionError} – tippen zum erneuten Verbinden`
            : hasQueued
            ? `${queuedCount} ausstehende Einträge – tippen zum Senden`
            : isConnected
            ? 'Live Sync aktiv – tippen zum Prüfen'
            : 'Verbinde… – tippen zum erneuten Verbinden';

          const ariaLabel = title.startsWith(label) ? title : `${label}: ${title}`;

          return (
            <button
              type="button"
              onClick={() => onReconnect?.()}
              className={`pressable focus-ring min-h-[36px] inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-2xs font-semibold tracking-wide transition ${
                isFault
                  ? 'bg-critical/20 hover:bg-critical/30 border border-critical/40 text-critical-soft'
                  : hasQueued
                  ? 'bg-accent-dim/20 hover:bg-accent-dim/30 border border-accent/40 text-accent'
                  : isConnected
                  ? 'bg-positive-dim/20 hover:bg-positive-dim/30 text-positive'
                  : 'bg-accent-dim/20 hover:bg-accent-dim/30 text-accent'
              }`}
              title={title}
              aria-label={ariaLabel}
            >
              {isFault || hasQueued ? (
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${isFlushingOutbox ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    isConnected ? 'bg-positive animate-pulse-soft' : 'bg-accent animate-pulse-soft'
                  }`}
                />
              )}
              <span
                role={isFault ? 'alert' : 'status'}
                aria-live={isFault ? 'assertive' : 'polite'}
                aria-atomic="true"
                className="whitespace-nowrap"
              >
                {label}
              </span>
            </button>
          );
        })()}

        {/* Conference Button (school leadership only) */}
        {canAccessConference && (
          <button
            type="button"
            data-tour="conference-button"
            onClick={() => setConferenceModalOpen(true)}
            className="hidden sm:inline-flex pressable focus-ring min-h-[44px] min-w-[44px] justify-center px-2.5 py-1.5 rounded-xl bg-accent hover:brightness-105 text-on-accent font-bold text-sm items-center gap-1.5 shadow-sm transition"
            title="Klassenkonferenz & Notenbeschluss im Vollbildmodus (Schulleitung & Administrator)"
          >
            <Scale className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only xl:not-sr-only whitespace-nowrap">Konferenz</span>
          </button>
        )}

        {/* Leadership Mahnungen Button */}
        {isSchoolLeadership && (
          <button
            type="button"
            onClick={() => setTimeoutEscalationOpen(true)}
            className="hidden sm:inline-flex pressable focus-ring min-h-[44px] min-w-[44px] justify-center px-2.5 py-1.5 rounded-xl bg-critical/20 hover:bg-critical/30 text-critical-soft border border-critical/30 font-bold text-sm items-center gap-1.5 transition"
            title="Time-Out Mahnstufen & Elternvereinbarungen (Mahnstufen 3, 6, 9...)"
          >
            <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="sr-only xl:not-sr-only whitespace-nowrap">Mahnungen</span>
            {pendingTimeoutCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-critical text-surface-lowest text-2xs font-bold leading-none animate-pulse">
                {pendingTimeoutCount}
              </span>
            )}
          </button>
        )}

        <div className="hidden sm:flex items-center gap-1.5">
          <ThemeToggle />
          <button
            type="button"
            data-tour="help-button"
            onClick={() => setReleaseHistoryOpen(true)}
            className="icon-button pressable focus-ring hover:text-accent"
            title="Hilfe, Änderungen & Versionsverlauf öffnen"
            aria-label="Hilfe, Änderungen und Versionsverlauf"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        </div>

        {/* Consolidated User Avatar & Tools Menu */}
        <div className="relative" ref={menuContainerRef}>
          <button
            ref={menuTriggerRef}
            type="button"
            data-tour="account-menu-button"
            onClick={handleTriggerClick}
            onKeyDown={handleTriggerKeyDown}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuOpen ? menuId : undefined}
            aria-label={avatarAriaLabel}
            className="relative pressable focus-ring min-h-[44px] min-w-[44px] flex items-center justify-center gap-2 rounded-full p-1 lg:pr-2.5 bg-surface-3/80 hover:bg-surface-bright border border-hairline/60 transition"
          >
            <span className="w-8 h-8 rounded-full bg-accent text-on-accent flex items-center justify-center font-bold text-2xs shrink-0">
              {currentUser.teacher?.shortName ? (
                <span className="uppercase">{currentUser.teacher.shortName.slice(0, 3)}</span>
              ) : (
                <UserIcon className="w-4 h-4" aria-hidden="true" />
              )}
            </span>
            {hasMobileEscalationBadge && (
              <span
                aria-hidden="true"
                className="sm:hidden absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-critical text-surface-lowest text-2xs font-bold flex items-center justify-center leading-none"
              >
                {pendingTimeoutCount}
              </span>
            )}
            <span className="hidden lg:inline text-sm font-semibold text-on-surface truncate max-w-[110px]">
              {userShort}
            </span>
            <ChevronDown
              className={`hidden lg:inline w-3.5 h-3.5 text-on-surface-variant transition-transform ${menuOpen ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {menuOpen && (
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              aria-label="Konto- und Systemwerkzeuge"
              onKeyDown={handleMenuKeyDown}
              className="absolute right-0 mt-2 w-64 rounded-2xl surface-3 shadow-xl py-2 z-50 border border-hairline"
            >
              <div className="px-3.5 py-2 border-b border-hairline mb-1">
                <p className="text-sm font-bold text-on-surface truncate">
                  {currentUser.teacher?.fullName || currentUser.username}
                </p>
                <p className="text-2xs text-on-surface-variant truncate">
                  {currentUser.teacher?.shortName ? `${currentUser.teacher.shortName} · ` : ''}
                  {isHeadmaster ? 'Schulleitung' : currentUser.role}
                </p>
              </div>

              {canAccessConference && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    setConferenceModalOpen(true);
                  }}
                  className="menu-item sm:hidden"
                >
                  <Scale className="w-4 h-4 text-accent" />
                  <span>Konferenz-Modus</span>
                </button>
              )}

              {isSchoolLeadership && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    setTimeoutEscalationOpen(true);
                  }}
                  className="menu-item sm:hidden justify-between"
                >
                  <span className="flex items-center gap-2.5">
                    <Clock className="w-4 h-4 text-critical" />
                    <span>Mahnstufen &amp; Elterngespräche</span>
                  </span>
                  {pendingTimeoutCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-critical text-surface-lowest text-2xs font-bold">
                      {pendingTimeoutCount}
                    </span>
                  )}
                </button>
              )}

              {currentClass && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    setPupilManagerOpen(true);
                  }}
                  className="menu-item"
                >
                  <Users className="w-4 h-4 text-on-surface-variant" />
                  <span>Schülerverwaltung ({currentClass.name})</span>
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  setNotificationSettingsOpen(true);
                }}
                className="menu-item justify-between"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Mail
                    className={`w-4 h-4 shrink-0 ${
                      showMissingRecoveryBadge ? 'text-caution' : 'text-accent'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate">E-Mail &amp; Passwort-Reset</span>
                </span>
                {showMissingRecoveryBadge && (
                  <span className="px-2 py-0.5 rounded-full bg-caution/15 border border-caution/30 text-caution text-2xs font-semibold shrink-0">
                    Fehlt
                  </span>
                )}
              </button>

              {showWebUntisMenuItem && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    setWebUntisConnectOpen(true);
                  }}
                  className={`menu-item justify-between ${
                    webUntisFailedCount > 0 ? 'bg-critical/10' : ''
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <RefreshCw
                      className={`w-4 h-4 shrink-0 ${
                        webUntisFailedCount > 0
                          ? 'text-critical'
                          : webUntisConnected
                            ? 'text-positive'
                            : 'text-on-surface-variant'
                      }`}
                      aria-hidden="true"
                    />
                    <span className="truncate">WebUntis-Konto</span>
                  </span>
                  {webUntisFailedCount > 0 ? (
                    <span className="px-2 py-0.5 rounded-full bg-critical/20 border border-critical/40 text-critical text-2xs font-bold shrink-0">
                      {webUntisFailedCount} Fehler
                    </span>
                  ) : webUntisConnected === true ? (
                    <span className="px-2 py-0.5 rounded-full bg-positive/15 border border-positive/30 text-positive text-2xs font-semibold shrink-0">
                      Verbunden
                    </span>
                  ) : webUntisConnected === false ? (
                    <span className="px-2 py-0.5 rounded-full bg-surface-2 border border-hairline text-on-surface-variant text-2xs font-semibold shrink-0">
                      Nicht verknüpft
                    </span>
                  ) : null}
                </button>
              )}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  withViewTransition(toggle);
                  closeMenu();
                }}
                className="menu-item sm:hidden"
              >
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4 text-accent" aria-hidden="true" />
                ) : (
                  <Moon className="w-4 h-4 text-accent" aria-hidden="true" />
                )}
                <span>{theme === 'dark' ? 'Helles Design' : 'Dunkles Design'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  setOnboardingOpen(true);
                }}
                className="menu-item"
              >
                <GraduationCap className="w-4 h-4 text-accent" />
                <span>Einführungstour starten</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  setReleaseHistoryOpen(true);
                }}
                className="menu-item sm:hidden"
              >
                <HelpCircle className="w-4 h-4 text-accent" />
                <span>Hilfe &amp; Änderungen</span>
              </button>

              {isSchoolLeadership && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    setAllClassesExportOpen(true);
                  }}
                  className="menu-item"
                >
                  <FileText className="w-4 h-4 text-positive" />
                  <span>Gesamtexport aller Klassen (PDF)</span>
                </button>
              )}

              {isAccountAdministrator && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    setAdminAccountsOpen(true);
                  }}
                  className="menu-item"
                >
                  <KeyRound className="w-4 h-4 text-accent" />
                  <span>Konten verwalten</span>
                </button>
              )}

              {(currentUser.role === 'admin' || currentUser.role === 'head_teacher' || isSchoolLeadership) && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    setBehaviorTagManagerOpen(true);
                  }}
                  className="menu-item"
                >
                  <Tag className="w-4 h-4 text-accent" />
                  <span>Verhaltenstags verwalten</span>
                </button>
              )}

              {(currentUser.role === 'admin' || currentUser.role === 'head_teacher') && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    onDownloadBackup();
                  }}
                  className="menu-item"
                >
                  <Download className="w-4 h-4 text-accent" />
                  <span>1-Klick Backup herunterladen</span>
                </button>
              )}

              {isSystemAdministrator && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu();
                    setAdminRestoreOpen(true);
                  }}
                  className="menu-item"
                  data-tone="danger"
                >
                  <RotateCcw className="w-4 h-4 text-critical" />
                  <span>System-Wiederherstellung</span>
                </button>
              )}

              <div className="my-1 border-t border-hairline" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  closeMenu();
                  onLogout();
                }}
                className="menu-item"
                data-tone="danger"
              >
                <LogOut className="w-4 h-4 text-critical" />
                <span>Abmelden</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
