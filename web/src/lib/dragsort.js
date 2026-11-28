// Reordenar arrastrando (escalera de modelos, orden de respaldo): HTML5 drag & drop nativo, sin librerías.
// Autotest: node web/src/lib/dragsort.test.js
import { ref } from 'vue';

// Mueve el elemento de "from" a "to" en una copia de la lista. Fuera de rango o sin cambio: devuelve la misma lista.
export function moveItem(list, from, to) {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

// Handlers para un <li draggable>. onMove(from, to) aplica el cambio (y guarda, si corresponde).
export function useDragSort(onMove) {
  const dragFrom = ref(-1);
  const dragOver = ref(-1);
  return {
    dragFrom,
    dragOver,
    handlers: (i) => ({
      draggable: true,
      onDragstart: (e) => {
        // Escribiendo en una casilla o usando el menú de la fila: eso no es un arrastre.
        if (document.activeElement?.matches?.('input, textarea, select') || e.target.closest?.('[role="menu"]')) { e.preventDefault(); return; }
        dragFrom.value = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); },
      onDragover: (e) => { e.preventDefault(); dragOver.value = i; },
      onDragleave: () => { if (dragOver.value === i) dragOver.value = -1; },
      onDrop: (e) => { e.preventDefault(); const from = dragFrom.value; dragFrom.value = -1; dragOver.value = -1; if (from >= 0 && from !== i) onMove(from, i); },
      onDragend: () => { dragFrom.value = -1; dragOver.value = -1; }
    })
  };
}
