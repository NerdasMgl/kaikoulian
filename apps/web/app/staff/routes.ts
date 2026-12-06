export const areas = [
  ['editorial','教研与发布'],
  ['study','作答与课堂记录'],
  ['work','反馈与任务'],
  ['run','处理进度与故障'],
  ['money','练习额度与费用'],
] as const;

export type Area = typeof areas[number][0];
export type StaffRoute = {
  area: Area;
  id?: string;
  kind?: 'answer' | 'report' | 'session' | 'request';
  recordId?: string;
};
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export function parseStaffRoute(view: string[]): StaffRoute | null {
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
  if (view.length===2 && (area==='editorial'||area==='study')) return {area,id:first};
  if (area==='study' && view.length===4 && uuid.test(third)) {
    if (second==='answers') return {area,id:first,kind:'answer',recordId:third};
    if (second==='runs') return {area,id:first,kind:'report',recordId:third};
  }
  return null;
}

export const staffArea = (area:Area) => '/staff/'+area;
