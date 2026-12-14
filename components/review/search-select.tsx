"use client";

import type { ReactNode } from "react";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/ui/combobox";

/** Searchable single select (Base UI combobox). Filters on the item's label. */
export function SearchSelect<T extends { id: string }>({
  items,
  value,
  onChange,
  getLabel,
  renderItem,
  placeholder,
  emptyText = "No matches",
  disabled,
  ariaLabel,
}: {
  items: T[];
  value: T | null;
  onChange: (item: T | null) => void;
  getLabel: (item: T) => string;
  renderItem?: (item: T) => ReactNode;
  placeholder?: string;
  emptyText?: string;
  disabled?: boolean;
  ariaLabel: string;
}) {
  return (
    <Combobox<T>
      items={items}
      value={value}
      onValueChange={(v) => onChange((v as T | null) ?? null)}
      itemToStringLabel={getLabel}
      isItemEqualToValue={(a, b) => a.id === b.id}
      disabled={disabled}
    >
      <ComboboxInput placeholder={placeholder} aria-label={ariaLabel} disabled={disabled} className="w-full" />
      <ComboboxContent>
        <ComboboxEmpty>{emptyText}</ComboboxEmpty>
        <ComboboxList>
          {(item: T) => (
            <ComboboxItem key={item.id} value={item}>
              {renderItem ? renderItem(item) : getLabel(item)}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
