export const primaryAreas = [
  ['run','场次与事件'],
  ['editorial','教研与发布'],
  ['work','反馈与任务'],
  ['money','练习额度与费用'],
] as const;
const areas = [...primaryAreas, ['study','历史课堂记录'] as const];

export const editorialSections = [
  ['submissions','考生作答'],
  ['rubric','评分细则'],
  ['review','专家意见'],
  ['release','发布与历史'],
] as const;

export type Area = typeof areas[number][0];
type EditorialSection = typeof editorialSections[number][0];
export type StaffRoute = {
  area: Area;
  id?: string;
  kind?: 'answer' | 'report' | 'session' | 'request' | 'submission';
  recordId?: string;
  section?: EditorialSection;
  page?: number;
};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function parseStaffRoute(view: string[], query: Record<string, string | string[] | undefined> = {}): StaffRoute | null {
  const [area='editorial',first,second,third] = view;
  if (view.length<=1) {
    const match=areas.find(([key])=>key===area);
    return match?{area:match[0]}:null;
  }
  if (area==='run' && view.length===3 && uuid.test(second)) {
    if (first==='sessions') return {area,id:second,kind:'session'};
    if (first==='requests') return {area,id:second,kind:'request'};
  }
  if (!uuid.test(first)) return null;
  if (area==='editorial') {
    const page=typeof query.page==='string' && /^\d+$/.test(query.page) && Number.isSafeInteger(Number(query.page))
      ? Math.min(100000, Math.max(1, Number(query.page))) : 1;
    if (view.length===2) {
      const section=editorialSections.find(([key])=>key===query.section)?.[0] ?? 'submissions';
      return {area,id:first,section,page};
    }
    if (view.length===4 && second==='submissions' && uuid.test(third)) {
      return {area,id:first,kind:'submission',recordId:third,page};
    }
  }
  if (view.length===2 && area==='study') return {area,id:first};
  if (area==='study' && view.length===4 && uuid.test(third)) {
    if (second==='answers') return {area,id:first,kind:'answer',recordId:third};
    if (second==='runs') return {area,id:first,kind:'report',recordId:third};
  }
  return null;
}

export const staffArea = (area:Area) => '/staff/'+area;
export const staffAreaLabel = (area:Area) => areas.find(([key])=>key===area)?.[1];
export const editorialVersionPath = (id:string) => staffArea('editorial')+'/'+id;
export function editorialSectionPath(id:string, section:EditorialSection = 'submissions', page = 1) {
  const path=editorialVersionPath(id);
  if (section!=='submissions') return path+'?section='+section;
  return page===1 ? path : path+'?page='+page;
}
export function editorialSubmissionPath(versionId:string, submissionId:string, page:number) {
  return editorialVersionPath(versionId)+'/submissions/'+submissionId+(page===1?'':'?page='+page);
}
