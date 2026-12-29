import { coverUrl } from "../offline/album-art";
import type { ReadyAsset } from "./preparation";
import { AlbumArtwork } from "../AlbumArtwork";
import { t as tr } from "../i18n";
import type { ReactNode } from "react";
import { useRef } from "react";
import { SidebarItemMenu } from "../SidebarItemMenu";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Room, DeckItem } from "@church/slides-model";
import { SidebarRow } from "./SidebarRow";
import { SlidesIcon } from "./SlidesIcon";
function OrderRow({
  item,
  art,
  selected,
  movable,
  disabled,
  canDuplicate,
  choose,
  edit,
  duplicate,
  remove,
}: {
  item: DeckItem;
  art?: ReadonlyMap<string, ReadyAsset>;
  selected: boolean;
  movable: boolean;
  disabled: boolean;
  canDuplicate: boolean;
  choose: () => void;
  edit: () => void;
  duplicate: () => void;
  remove: () => void;
}) {
  const cover =
    item.arrangementId && item.albumArtVersion
      ? { arrangementId: item.arrangementId, version: item.albumArtVersion }
      : undefined;
  const src = cover && art?.get(coverUrl(cover))?.localSource;
  const {
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id, disabled: !movable });
  return (
    <div
      ref={setNodeRef}
      className={`sidebar-item-row ${isDragging ? "order-item-dragging" : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <SidebarRow
        ref={setActivatorNodeRef}
        {...listeners}
        pointerSelectionOnly
        className="service-order-item"
        style={{ touchAction: "pan-y" }}
        selected={selected}
        title={item.title}
        icon={
          <span
            role="img"
            aria-label={tr(
              item.kind.charAt(0).toUpperCase() + item.kind.slice(1),
            )}
            title={tr(item.kind.charAt(0).toUpperCase() + item.kind.slice(1))}
          >
            {item.kind === "song" && cover ? (
              <AlbumArtwork
                covers={[cover]}
                sharedSource={art ? (src ?? null) : undefined}
                fallback={<SlidesIcon name="song" />}
              />
            ) : (
              <SlidesIcon name={item.kind} />
            )}
          </span>
        }
        detail={
          item.slides.length
            ? tr("{v0} slides", { v0: item.slides.length })
            : tr("Divider · no slides")
        }
        onClick={choose}
      />
      {!disabled && (
        <SidebarItemMenu
          label={tr("Actions for {v0}", { v0: item.title })}
          actions={[
            { id: "edit", label: tr("Edit"), icon: "edit", choose: edit },
            {
              id: "duplicate",
              label: tr("Duplicate"),
              icon: "copy",
              disabled: !canDuplicate,
              choose: duplicate,
            },
            {
              id: "delete",
              label: tr("Delete"),
              icon: "trash",
              choose: remove,
            },
          ]}
        />
      )}
    </div>
  );
}
export function ServiceOrder({
  room,
  art,
  selected,
  canEdit,
  readOnly = false,
  canAdd = canEdit,
  canReorder = canEdit,
  choose,
  add,
  edit,
  duplicate,
  remove,
  reorder,
  sidebarToggle,
  loading,
  placeholder,
}: {
  room: Room | null;
  art?: ReadonlyMap<string, ReadyAsset>;
  selected: string | undefined;
  canEdit: boolean;
  readOnly?: boolean;
  canAdd?: boolean;
  canReorder?: boolean;
  sidebarToggle: ReactNode;
  loading?: boolean;
  placeholder?: ReactNode;
  choose: (id: string) => void;
  add: () => void;
  edit: (id: string) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  reorder: (ids: string[], revision: number) => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    }),
  );
  const drag = useRef<{ ids: string[]; revision: number } | null>(null);
  function end(event: DragEndEvent) {
    const start = drag.current;
    drag.current = null;
    if (
      !canReorder ||
      !start ||
      !event.over ||
      event.active.id === event.over.id
    )
      return;
    const from = start.ids.indexOf(String(event.active.id)),
      to = start.ids.indexOf(String(event.over.id));
    if (from >= 0 && to >= 0)
      reorder(arrayMove(start.ids, from, to), start.revision);
  }
  return (
    <aside className="slides-order" aria-label={tr("Order of Service")}>
      {sidebarToggle}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={() => {
          if (room)
            drag.current = {
              ids: room.items.map((i) => i.id),
              revision: room.service.revision,
            };
        }}
        onDragCancel={() => {
          drag.current = null;
        }}
        onDragEnd={end}
      >
        <SortableContext
          items={room?.items.map((i) => i.id) ?? []}
          strategy={verticalListSortingStrategy}
        >
          {room?.items.map((item) => (
            <OrderRow
              key={item.id}
              item={item}
              art={art}
              selected={selected === item.id}
              movable={canReorder}
              disabled={!canEdit}
              canDuplicate={room.items.length < 200}
              choose={() => choose(item.id)}
              edit={() => edit(item.id)}
              duplicate={() => duplicate(item.id)}
              remove={() => remove(item.id)}
            />
          ))}
        </SortableContext>
      </DndContext>
      {loading && placeholder}
      {!room && !loading && <p>{tr("Select a service to view its slides.")}</p>}
      {room && !readOnly && (
        <button
          className="secondary order-add-item"
          disabled={!canAdd || room.items.length >= 200}
          onClick={add}
        >
          <SlidesIcon name="add" />
          {tr("Item")}
        </button>
      )}
    </aside>
  );
}
