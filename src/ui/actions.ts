import { Projects, Records, Templates } from '../shared/db';
import { configUrls } from '../shared/messages';
import { normalizeConfig, uid } from '../shared/defaults';
import type { Job, Project, Template } from '../shared/types';
import { bg, requestSiteAccess } from './api';

export async function startProject(p: Project): Promise<Job> {
  const granted = await requestSiteAccess(configUrls(p.config));
  if (!granted) throw new Error('Site access was not granted. SmartScrape can only open pages you allow.');
  return bg<Job>({ type: 'job:start', projectId: p.id });
}

export async function duplicateProject(p: Project): Promise<Project> {
  const copy: Project = { ...p, id: uid('p_'), name: `${p.name} (copy)`, createdAt: Date.now(), updatedAt: Date.now(), lastRunAt: undefined, config: normalizeConfig(structuredClone(p.config)) };
  copy.config.schedule.enabled = false;
  await Projects.put(copy);
  return copy;
}

export async function saveAsTemplate(name: string, description: string, p: Project): Promise<Template> {
  const t: Template = { id: uid('t_'), name, description, createdAt: Date.now(), config: structuredClone(p.config) };
  t.config.schedule.enabled = false;
  await Templates.put(t);
  return t;
}

export async function deleteProject(p: Project): Promise<void> {
  await bg({ type: 'project:delete', projectId: p.id });
}

export async function projectStats(): Promise<{ projects: Project[]; counts: Record<string, number> }> {
  const projects = await Projects.list();
  const counts: Record<string, number> = {};
  await Promise.all(projects.map(async (p) => (counts[p.id] = await Records.count(p.id))));
  return { projects, counts };
}
