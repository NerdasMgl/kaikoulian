import { notFound } from 'next/navigation';
import Workbench from '../Workbench';
import { parseStaffRoute } from '../routes';

export default async function Page({ params }: { params: Promise<{ view?: string[] }> }) {
  const route = parseStaffRoute((await params).view || []);
  if (!route) notFound();
  return <Workbench route={route} />;
}
