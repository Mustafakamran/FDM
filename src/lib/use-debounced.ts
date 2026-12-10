import { useEffect, useState } from "react";

/** `value`, but only once it has stopped changing for `ms` (an empty value applies at once). */
export function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  const empty = value === "" || value == null;
  useEffect(() => {
    if (empty) {
      setSettled(value); // a fresh search after clearing doesn't flash the old one
      return;
    }
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms, empty]);
  return empty ? value : settled;
}
