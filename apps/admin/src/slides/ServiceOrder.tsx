import { t as tr } from "../i18n";
import type { ReactNode } from "react";
import { useId, useRef } from "react";
import { AppIcon } from "../AppIcon";
import {
  DndContext,
  MouseSensor,
  TouchSensor,
  KeyboardSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  sortableKeyboardCoordinates,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Room, DeckItem } from "@church/slides-model";
import { SidebarRow } from "./SidebarRow";
import { SlidesIcon } from "./SlidesIcon";
function OrderRow({
  item,
  selected,
  disabled,
  canDuplicate,
  choose,
  duplicate,
  remove,
}: {
  item: DeckItem;
  selected: boolean;
  disabled: boolean;
  canDuplicate: boolean;
  choose: () => void;
  duplicate: () => void;
  remove: () => void;
}) {
  const menuId = useId();
  const menu = useRef<HTMLDivElement>(null);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id, disabled });
  return (
    <div
      ref={setNodeRef}
      className={`order-item-row ${isDragging ? "order-item-dragging" : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <SidebarRow
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        style={{
          touchAction: "pan-y",
          paddingInlineEnd: disabled ? undefined : 48,
        }}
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
            <SlidesIcon name={item.kind} />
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
        <>
          <button
            type="button"
            className="secondary order-item-more"
            title={tr("Actions for {v0}", { v0: item.title })}
            aria-label={tr("Actions for {v0}", { v0: item.title })}
            popoverTarget={menuId}
            onClick={(event) => {
              const panel = menu.current;
              if (!panel) return;
              const bounds = event.currentTarget.getBoundingClientRect();
              const above = window.innerHeight - bounds.bottom < 100;
              panel.style.right = `${Math.max(4, window.innerWidth - bounds.right)}px`;
              panel.style.top = above ? "" : `${bounds.bottom + 4}px`;
              panel.style.bottom = above
                ? `${window.innerHeight - bounds.top + 4}px`
                : "";
            }}
          >
            <AppIcon name="more" />
          </button>
          <div
            id={menuId}
            ref={menu}
            popover="auto"
            className="order-item-menu"
            role="group"
            aria-label={tr("Actions for {v0}", { v0: item.title })}
          >
            <button
              type="button"
              className="secondary"
              disabled={!canDuplicate}
              onClick={() => {
                menu.current?.hidePopover();
                duplicate();
              }}
            >
              <AppIcon name="copy" />
              {tr("Duplicate")}
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => {
                menu.current?.hidePopover();
                remove();
              }}
            >
              <AppIcon name="trash" />
              {tr("Delete")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
export function ServiceOrder({
  room,
  selected,
  canEdit,
  choose,
  add,
  duplicate,
  remove,
  reorder,
  sidebarToggle,
  loading,
  placeholder,
}: {
  room: Room | null;
  selected: string | undefined;
  canEdit: boolean;
  sidebarToggle: ReactNode;
  loading?: boolean;
  placeholder?: ReactNode;
  choose: (id: string) => void;
  add: () => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  reorder: (ids: string[], revision: number) => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const drag = useRef<{ ids: string[]; revision: number } | null>(null);
  function end(event: DragEndEvent) {
    const start = drag.current;
    drag.current = null;
    if (!start || !event.over || event.active.id === event.over.id) return;
    const from = start.ids.indexOf(String(event.active.id)),
      to = start.ids.indexOf(String(event.over.id));
    if (from >= 0 && to >= 0)
      reorder(arrayMove(start.ids, from, to), start.revision);
  }
  return (
    <aside className="slides-order">
      <div className="order-heading">
        {sidebarToggle}
        <h2>{tr("Order of Service")}</h2>
      </div>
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
              selected={selected === item.id}
              disabled={!canEdit}
              canDuplicate={room.items.length < 200}
              choose={() => choose(item.id)}
              duplicate={() => duplicate(item.id)}
              remove={() => remove(item.id)}
            />
          ))}
        </SortableContext>
      </DndContext>
      {loading && placeholder}
      {!room && !loading && <p>{tr("Select a service to view its slides.")}</p>}
      {room && (
        <button
          className="secondary order-add-item"
          disabled={!canEdit || room.items.length >= 200}
          onClick={add}
        >
          <SlidesIcon name="add" />
          {tr("Add item")}
        </button>
      )}
    </aside>
  );
}
