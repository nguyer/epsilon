import { useRef, type ReactNode } from "react";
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
export function SortableServiceItems({
  sidebar = false,
  ids,
  revision,
  reorder,
  children,
  disabled,
}: {
  sidebar?: boolean;
  ids: string[];
  revision: number;
  reorder: (ids: string[], revision: number) => void;
  children: ReactNode;
  disabled: boolean;
}) {
  const sensors = useSensors(
      useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
      useSensor(TouchSensor, {
        activationConstraint: { delay: 200, tolerance: 8 },
      }),
      useSensor(KeyboardSensor, {
        coordinateGetter: sortableKeyboardCoordinates,
      }),
    ),
    drag = useRef<{ ids: string[]; revision: number } | null>(null);
  function end(e: DragEndEvent) {
    const start = drag.current;
    drag.current = null;
    if (disabled || !start || !e.over || e.active.id === e.over.id) return;
    const from = start.ids.indexOf(String(e.active.id)),
      to = start.ids.indexOf(String(e.over.id));
    if (from >= 0 && to >= 0)
      reorder(arrayMove(start.ids, from, to), start.revision);
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={() => {
        drag.current = { ids: [...ids], revision };
      }}
      onDragCancel={() => {
        drag.current = null;
      }}
      onDragEnd={end}
    >
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {sidebar ? children : <ol className="service-order">{children}</ol>}
      </SortableContext>
    </DndContext>
  );
}
export function SortableServiceItem({
  id,
  label,
  disabled,
  children,
}: {
  id: string;
  label: string;
  disabled: boolean;
  children: ReactNode;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled });
  const interactive = (target: EventTarget | null) =>
    target instanceof Element &&
    !!target.closest(
      "button:not([data-service-item-toggle]),a,input,select,textarea,label,summary,[contenteditable='true']",
    );
  return (
    <li
      ref={setNodeRef}
      {...attributes}
      role="listitem"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-roledescription="sortable service item"
      onMouseDown={(e) => {
        if (!interactive(e.target)) listeners?.onMouseDown?.(e);
      }}
      onTouchStart={(e) => {
        if (!interactive(e.target)) listeners?.onTouchStart?.(e);
      }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget) listeners?.onKeyDown?.(e);
      }}
      className={`service-item draggable-service-item ${isDragging ? "service-item-dragging" : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {children}
    </li>
  );
}

export function SortableChartItem({
  id,
  disabled,
  children,
}: {
  id: string;
  disabled: boolean;
  children: ReactNode;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id, disabled });
  return (
    <div
      ref={setNodeRef}
      className={
        "sidebar-item-row" + (isDragging ? " order-item-dragging" : "")
      }
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        touchAction: "pan-y",
      }}
      onMouseDown={(e) => {
        if (!(e.target as Element).closest(".sidebar-item-more"))
          listeners?.onMouseDown?.(e);
      }}
      onTouchStart={(e) => {
        if (!(e.target as Element).closest(".sidebar-item-more"))
          listeners?.onTouchStart?.(e);
      }}
    >
      {children}
    </div>
  );
}
