import { DropTargetIcon } from "./Icons";

interface DropzoneViewProps {
  isDragging: boolean;
  draggedCount: number | null;
}

export function DropzoneView({ isDragging, draggedCount }: DropzoneViewProps) {
  return (
    <section
      className={`view dropzone-view${isDragging ? " is-dragging" : ""}`}
      aria-label="拖放待删除项目"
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
                  <strong>松开鼠标</strong>以扫描 {draggedCount} 个项目
                </>
              ) : (
                <>
                  <strong>松开鼠标</strong>以开始安全校验
                </>
              )
            ) : (
              <>
                <strong>拖放</strong>文件或文件夹<strong>到此处</strong>
              </>
            )}
          </h2>

          <p className="dropzone-subtitle">
            {isDragging
              ? "松手后将先校验路径与统计体积，确认后再执行删除"
              : "支持分批持续拖入 · 也可拖到 Dock 图标高速直删"}
          </p>
        </div>
      </div>
    </section>
  );
}
