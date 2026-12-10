import { StatusBanner } from '../../components/ui/StatusBanner';

export interface YellowCardAlert {
  pupil_id: number;
  pupil_name: string;
  class_name: string;
  yellow_count: number;
}

export interface AppBannersProps {
  yellowAlertError: string | null;
  yellowAlerts: YellowCardAlert[];
  onRetryAlerts: () => void;
  isLockedByConference: boolean;
}

/** Alert-load failure and conference-lock notices shown above the main content. */
export function AppBanners({ yellowAlertError, onRetryAlerts, isLockedByConference }: AppBannersProps) {
  return (
    <>
      {/* Alert Load Error Banner */}
      {yellowAlertError && (
        <StatusBanner
          tone="error"
          action={
            <button
              type="button"
              onClick={onRetryAlerts}
              className="focus-ring underline underline-offset-2 font-bold shrink-0"
            >
              Erneut versuchen
            </button>
          }
          className="rounded-none border-x-0 border-t-0 border-b border-rose-500/30 bg-rose-500/15 px-6 py-2 text-rose-200"
        >
          Gelbe-Karten-Alarm konnte nicht geladen werden: {yellowAlertError}
        </StatusBanner>
      )}

      {/* Conference Locked Banner */}
      {isLockedByConference && (
        <StatusBanner
          tone="error"
          liveMode="polite"
          className="rounded-none border-x-0 border-t-0 border-b border-red-500/40 bg-red-500/20 px-6 py-2 text-red-300 text-center font-bold"
        >
          🔒 Die Notenabstimmung für diese Klasse ist durch die Konferenzleitung gesperrt. Änderungen sind deaktiviert.
        </StatusBanner>
      )}
    </>
  );
}
