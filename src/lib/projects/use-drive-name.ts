import { useMemo } from "react";
import { useProjects } from "../../store/projects";
import { preferredDriveName } from "./couples";

/** A connected drive's name as Notion cards spell it (falls back to its cleaned-up volume name). */
export function useDriveName(volume: string): string {
  const projects = useProjects((s) => s.projects);
  const success = useProjects((s) => s.successProjects);
  const hidden = useProjects((s) => s.hiddenProjects);
  return useMemo(() => {
    const names = [...projects, ...(success ?? []), ...(hidden ?? [])].flatMap((p) => p.hardDrives);
    return preferredDriveName(volume, names);
  }, [volume, projects, success, hidden]);
}
