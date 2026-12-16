import PeopleView from "@/components/people/PeopleView";

export default async function PeoplePage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams;
  return <PeopleView initialTab={tab} />;
}
