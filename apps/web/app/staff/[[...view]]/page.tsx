import { notFound } from 'next/navigation';
import Workbench from '../Workbench';
import { parseStaffRoute } from '../routes';

export default async function Page({ params, searchParams }: {
  params: Promise<{ view?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{view}, query] = await Promise.all([params, searchParams]);
  const route = parseStaffRoute(view || [], query);
  if (!route) notFound();
  return <Workbench route={route} />;
}
