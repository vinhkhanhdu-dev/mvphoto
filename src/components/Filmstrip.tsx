import { Check, CopyCheck, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { isEdited } from '../engine/edit';
import { forget, refreshThumbs } from '../media';
import { useStore } from '../store';

export function Filmstrip() {
  const photos = useStore((s) => s.photos);
  const currentId = useStore((s) => s.currentId);
  const selected = useStore((s) => s.selected);
  const { open, toggleSelected, selectRange, selectAll, removePhoto, syncToSelected, set } =
    useStore.getState();
  const current = useRef<HTMLLIElement>(null);

  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [currentId]);

  const others = selected.filter((id) => id !== currentId).length;
  const allSelected = selected.length === photos.length;
  const sync = () => {
    const ids = syncToSelected();
    set({ notice: `Đã áp dụng chỉnh sửa cho ${ids.length} ảnh. Khung cắt và vết đã xóa bằng cọ của từng ảnh được giữ nguyên.` });
    void refreshThumbs(ids);
  };

  return (
    <footer className="strip" data-single={photos.length === 1 || undefined}>
      <div className="strip-bar">
        <span>
          {photos.length} ảnh{selected.length > 0 && `, đã chọn ${selected.length}`}
        </span>
        <button className="link" onClick={() => selectAll(!allSelected)}>
          {allSelected ? 'Bỏ chọn' : 'Chọn tất cả'}
        </button>
        <button disabled={!others} onClick={sync} title="Chép mọi chỉnh sửa của ảnh đang mở, trừ khung cắt và vết xóa bằng cọ">
          <CopyCheck size={15} aria-hidden />
          {others ? `Áp dụng cho ${others} ảnh đã chọn` : 'Chọn ảnh để áp dụng hàng loạt'}
        </button>
      </div>
      <ul>
        {photos.map((p) => {
          const isSelected = selected.includes(p.id);
          return (
            <li
              key={p.id}
              ref={p.id === currentId ? current : undefined}
              data-current={p.id === currentId || undefined}
              data-selected={isSelected || undefined}
            >
              <button
                className="thumb"
                aria-label={`Mở ${p.name}`}
                aria-current={p.id === currentId}
                title={p.name}
                onClick={(e) => {
                  if (e.shiftKey) selectRange(p.id);
                  else if (e.ctrlKey || e.metaKey) toggleSelected(p.id);
                  else open(p.id);
                }}
              >
                <img src={p.thumb} alt="" />
              </button>
              <button
                className="thumb-check"
                role="checkbox"
                aria-checked={isSelected}
                aria-label={`Chọn ${p.name}`}
                onClick={() => toggleSelected(p.id)}
              >
                {isSelected && <Check size={12} strokeWidth={3} />}
              </button>
              <button
                className="thumb-remove"
                aria-label={`Gỡ ${p.name} khỏi danh sách`}
                title="Gỡ khỏi danh sách (file gốc không bị xóa)"
                onClick={() => {
                  removePhoto(p.id);
                  forget(p.id);
                }}
              >
                <X size={12} />
              </button>
              {isEdited(p.edit) && <span className="thumb-edited" title="Đã chỉnh sửa" />}
            </li>
          );
        })}
      </ul>
    </footer>
  );
}
