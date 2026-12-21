import { useI18n } from "../i18n";
import { DropTargetIcon } from "./Icons";

interface DropzoneViewProps {
  isDragging: boolean;
  draggedCount: number | null;
}

export function DropzoneView({ isDragging, draggedCount }: DropzoneViewProps) {
  const { t } = useI18n();

  return (
    <section
      className={`view dropzone-view${isDragging ? " is-dragging" : ""}`}
      aria-label={t.dropzone.ariaLabel}
    >
      <div className="scroll-panel dropzone-scroll">
        <div className="dropzone-canvas">
          <div
            className={`dropzone-well${isDragging ? " is-dragging" : ""}`}
            aria-hidden="true"
          >
            <DropTargetIcon className="dropzone-well-icon" />
          </div>

          <h2 className="dropzone-headline">
            {isDragging ? (
              draggedCount && draggedCount > 0 ? (
                <>
                  <strong>{t.dropzone.headlineDragStrong}</strong>
                  {t.dropzone.headlineDragCountSuffix(draggedCount)}
                </>
              ) : (
                <>
                  <strong>{t.dropzone.headlineDragStrong}</strong>
                  {t.dropzone.headlineDragDefaultSuffix}
                </>
              )
            ) : (
              <>
                <strong>{t.dropzone.headlineIdleStrong1}</strong>
                {t.dropzone.headlineIdleMiddle}
                <strong>{t.dropzone.headlineIdleStrong2}</strong>
              </>
            )}
          </h2>

          <p className="dropzone-subtitle">
            {isDragging
              ? t.dropzone.subtitleDragging
              : t.dropzone.subtitleIdle}
          </p>
        </div>
      </div>
    </section>
  );
}
