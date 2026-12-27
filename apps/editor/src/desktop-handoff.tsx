import "./desktop-handoff.css";
import { useEffect, useRef, type ReactElement } from "react";
import { ExternalLink, Layers } from "lucide-react";
import { openDesktopUrl } from "./desktop-handoff.ts";

/**
 * Interstitial shown when "Open links in desktop app" hands a room link off to Draftroom Desktop,
 * preventing the room from connecting in both places at once while letting the user continue here.
 */
export function DesktopHandoffView({
  desktopUrl,
  onContinueHere,
}: {
  readonly desktopUrl: string;
  readonly onContinueHere: () => void;
}): ReactElement {
  const launchedRef = useRef(false);

  // The address can change to another link while this page is open. Nothing here is lost by a reload.
  useEffect(() => {
    const reload = () => window.location.reload();
    window.addEventListener("hashchange", reload);

    return () => window.removeEventListener("hashchange", reload);
  }, []);

  useEffect(() => {
    if (launchedRef.current) return;
    launchedRef.current = true;
    openDesktopUrl(desktopUrl);
  }, [desktopUrl]);

  return (
    <section className="desktop-handoff" aria-labelledby="desktop-handoff-heading">
      <div className="desktop-handoff-card">
        <div className="desktop-handoff-brand">
          <Layers size={16} aria-hidden="true" />
          <span>Draftroom</span>
        </div>
        <h1 id="desktop-handoff-heading">Opened in the desktop app</h1>
        <p>
          Draftroom asked your computer to open this shared file in the desktop app. If the app did
          not open or is not installed, you can load the file in this browser instead.
        </p>
        <div className="desktop-handoff-actions">
          <button type="button" className="desktop-handoff-primary" onClick={onContinueHere}>
            Continue here
          </button>
          <button
            type="button"
            className="desktop-handoff-secondary"
            onClick={() => openDesktopUrl(desktopUrl)}
          >
            <ExternalLink size={14} aria-hidden="true" />
            Open in desktop app again
          </button>
        </div>
      </div>
    </section>
  );
}
