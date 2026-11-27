import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search } from 'lucide-react';
import { UFT_CAREERS } from '../../data';

// Ignora mayúsculas y tildes al buscar ("ingenieria" encuentra "Ingeniería")
const normalize = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

interface CareerSearchProps {
  value: string;
  onChange: (career: string) => void;
  inputClassName?: string;
  placeholder?: string;
}

/**
 * Buscador de carreras UFT para el registro. Reemplaza al <select> nativo, donde la rueda del mouse
 * cambiaba la carrera sin abrir la lista (prueba 1). Se escribe parte del nombre y se elige de la lista
 * filtrada, agrupada por facultad. Teclado: flechas, Enter y Esc.
 */
export const CareerSearch: React.FC<CareerSearchProps> = ({ value, onChange, inputClassName, placeholder = 'Escribe para buscar tu carrera' }) => {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const groups = useMemo(() => {
    const q = normalize(query.trim());
    return UFT_CAREERS
      .map(g => ({ faculty: g.faculty, careers: g.careers.filter(c => !q || normalize(c).includes(q) || normalize(g.faculty).includes(q)) }))
      .filter(g => g.careers.length > 0);
  }, [query]);
  const flat = useMemo(() => groups.flatMap(g => g.careers), [groups]);

  // La lista se dibuja en <body> con posición fija: dentro de la tarjeta del registro (overflow-hidden) quedaba
  // recortada. Se ubica bajo el campo, o sobre él si abajo no hay espacio, y sigue al campo al desplazar la página.
  const [listPosition, setListPosition] = useState<React.CSSProperties>({});
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const box = wrapperRef.current?.getBoundingClientRect();
      if (!box) return;
      const gap = 4;
      const margin = 8;
      const below = window.innerHeight - box.bottom - gap - margin;
      const above = box.top - gap - margin;
      const openUp = below < 200 && above > below;
      setListPosition({
        left: box.left,
        width: box.width,
        maxHeight: Math.max(120, Math.min(256, openUp ? above : below)),
        ...(openUp ? { bottom: window.innerHeight - box.top + gap } : { top: box.bottom + gap }),
      });
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  // Cerrar al hacer clic fuera
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!wrapperRef.current?.contains(target) && !listRef.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => setActive(0), [query]);

  // Mantener visible la opción marcada con el teclado. Solo se desplaza la lista: scrollIntoView movía también
  // la tarjeta y la página. Al pasar el mouse no hace falta (la opción ya está a la vista).
  useEffect(() => {
    const list = listRef.current;
    const option = list?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!list || !option) return;
    const listBox = list.getBoundingClientRect();
    const optionBox = option.getBoundingClientRect();
    if (optionBox.top < listBox.top) list.scrollTop -= listBox.top - optionBox.top;
    else if (optionBox.bottom > listBox.bottom) list.scrollTop += optionBox.bottom - listBox.bottom;
  }, [active, open]);

  const choose = (career: string) => {
    onChange(career);
    setQuery('');
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive(i => Math.min(i + 1, flat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(i => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (flat[active]) choose(flat[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  let index = -1;
  return (
    <div ref={wrapperRef} className="relative">
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        autoComplete="off"
        // Con la lista cerrada se muestra la carrera elegida; al escribir, lo que se busca
        value={open ? query : value}
        placeholder={value || placeholder}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        name="uft-career-search"
        // Chrome ignora autoComplete="off" y rellenaba este campo con el RUT guardado del login:
        // solo se acepta texto si el campo tiene el foco (escritura real del usuario).
        onChange={(e) => {
          if (document.activeElement !== e.target) return;
          setQuery(e.target.value); setOpen(true);
        }}
        onKeyDown={onKeyDown}
        // Con Tab se pasa al campo siguiente y la lista se cierra
        onBlur={() => setOpen(false)}
        className={inputClassName}
      />
      {open ? (
        <Search className="w-4 h-4 text-white/80 absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
      ) : (
        <ChevronDown className="w-4 h-4 text-white absolute right-4 top-1/2 -translate-y-1/2 pointer-events-none" />
      )}

      {open && createPortal(
        <ul
          ref={listRef}
          role="listbox"
          style={listPosition}
          // Evita que arrastrar la barra de desplazamiento quite el foco del campo y cierre la lista
          onMouseDown={(e) => e.preventDefault()}
          className="fixed z-[80] overflow-y-auto overscroll-contain rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-1 text-xs"
        >
          {groups.length === 0 && (
            <li className="px-4 py-3 text-slate-500 dark:text-slate-400">No hay carreras que coincidan con "{query}".</li>
          )}
          {groups.map(group => (
            <li key={group.faculty} role="presentation">
              <p className="px-4 pt-2 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                Facultad de {group.faculty}
              </p>
              <ul role="presentation">
                {group.careers.map(c => {
                  index++;
                  const i = index;
                  const isActive = i === active;
                  return (
                    <li
                      key={c}
                      role="option"
                      data-index={i}
                      aria-selected={c === value}
                      onMouseEnter={() => setActive(i)}
                      // mousedown para elegir antes de que el input pierda el foco
                      onMouseDown={(e) => { e.preventDefault(); choose(c); }}
                      className={`px-4 py-2 cursor-pointer ${
                        isActive ? 'bg-[#3a9ad9]/15 text-[#092c4c] dark:text-sky-200' : 'text-slate-700 dark:text-slate-200'
                      } ${c === value ? 'font-bold' : 'font-medium'}`}
                    >
                      {c}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>,
        document.body
      )}
    </div>
  );
};
