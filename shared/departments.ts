export interface DepartmentPage {
  id: string;
  title: string;
  version: number;
  expires: string | null;
  publishedAt: string;
}
export interface Department {
  id: string;
  name: string;
  version: number;
  members: string[];
  pages: DepartmentPage[];
}
export interface ProjectDepartment {
  id: string;
  name: string;
  enabled: boolean;
  pages: (DepartmentPage & { url?: string })[];
}
export interface Passage {
  title: string;
  text: string;
  offset: number;
  total: number;
  version?: number;
  publishedAt?: string;
  expires?: string | null;
}
