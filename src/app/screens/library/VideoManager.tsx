/**
 * Editor-side video management (SPEC §7 videos): edit (label and start) /
 * reorder (once there are two) / remove / add. Writes are immediate (same precedent as
 * ConceptPicker concept tags) — they do NOT participate in the editor form's
 * dirty-state save. One edit form open at a time.
 */
import { useRef, useState } from 'react';
import { formatTime } from '../../../shared/videoTime';
import { deleteMedia, reorderMedia, useMedia, type MediaOwner } from '../../db/repo';
import { haptic } from '../../pwa/haptics';
import { ArmedFuse, useArmed } from '../../ui/kit/ConfirmButton';
import { ArrowDown, ArrowUp, Icon, Pencil, Trash } from '../../ui/icons';
import { AddVideoField } from '../../ui/video/AddVideoField';
import { VideoEditForm } from '../../ui/video/VideoEditForm';
import { videoCardModel, type VideoCardModel } from '../../ui/video/videoUiLogic';
import '../../ui/video/video.css';
import './library.css';

/** The row's second line: where the link plays, and from when ("Google Drive · 12:30"). */
export function videoRowDetail(model: VideoCardModel, url: string): string {
  if (model.source === '') return url;
  return model.start !== null ? `${model.source} · ${formatTime(model.start)}` : model.source;
}

/**
 * Compact two-step remove on an icon button (phase5 spec OQ13: different
 * markup, an `aria-label` swap), on the kit's arm (`useArmed`: the one 5 s
 * window) and fuse (`ArmedFuse`, owner decision 2026-10-09).
 */
export function RemoveVideoButton({ onConfirm }: { onConfirm: () => void }) {
  const [armed, setArmed] = useArmed<true>();
  return (
    <ArmedFuse armed={armed !== null}>
      <button
        type="button"
        className={armed !== null ? 'k-iconbtn lb-video-remove--armed' : 'k-iconbtn'}
        aria-label={armed !== null ? 'Tap again to remove video' : 'Remove video'}
        onClick={() => {
          if (armed !== null) {
            setArmed(null);
            onConfirm();
          } else {
            haptic('warn');
            setArmed(true);
          }
        }}
      >
        <Icon icon={Trash} />
      </button>
    </ArmedFuse>
  );
}

export function VideoManager({ owner }: { owner: MediaOwner }) {
  const media = useMedia(owner) ?? [];
  const [editingId, setEditingId] = useState<string | null>(null);
  // Each row's Edit button, so a closing form hands focus back to it.
  const editButtons = useRef(new Map<string, HTMLButtonElement>());

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= media.length) return;
    const ids = media.map((row) => row.id);
    const [id] = ids.splice(index, 1);
    if (id === undefined) return;
    ids.splice(target, 0, id);
    haptic('tick');
    void reorderMedia(ids);
  };

  return (
    <div className="v-manager">
      {media.map((row, index) => {
        const model = videoCardModel(row);
        const editing = editingId === row.id;
        return (
          <div key={row.id} className="k-box v-manager__item">
            <div className="v-manager__row">
              <div className="v-manager__text">
                <span className="v-manager__title">{model.label}</span>
                <span className="v-manager__provider">{videoRowDetail(model, row.url)}</span>
              </div>
              <div className="v-manager__actions">
                <button
                  ref={(button) => {
                    if (button === null) editButtons.current.delete(row.id);
                    else editButtons.current.set(row.id, button);
                  }}
                  type="button"
                  className="k-iconbtn"
                  aria-label="Edit video"
                  aria-expanded={editing}
                  onClick={() => {
                    haptic('tick');
                    setEditingId(editing ? null : row.id);
                  }}
                >
                  <Icon icon={Pencil} />
                </button>
                {media.length > 1 && (
                  <>
                    <button
                      type="button"
                      className="k-iconbtn"
                      aria-label="Move video up"
                      disabled={index === 0}
                      onClick={() => move(index, -1)}
                    >
                      <Icon icon={ArrowUp} />
                    </button>
                    <button
                      type="button"
                      className="k-iconbtn"
                      aria-label="Move video down"
                      disabled={index === media.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      <Icon icon={ArrowDown} />
                    </button>
                  </>
                )}
                <RemoveVideoButton onConfirm={() => void deleteMedia(row.id)} />
              </div>
            </div>
            {editing && (
              <VideoEditForm
                media={row}
                model={model}
                onDone={() => {
                  setEditingId(null);
                  editButtons.current.get(row.id)?.focus();
                }}
              />
            )}
          </div>
        );
      })}
      <AddVideoField owner={owner} />
    </div>
  );
}
