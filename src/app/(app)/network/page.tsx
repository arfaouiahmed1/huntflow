import PeopleView from "@/components/people/PeopleView";

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; company?: string | string[] }>;
}) {
  const { tab, company } = await searchParams;
  return <PeopleView initialTab={tab} initialCompanyId={typeof company === "string" ? company : undefined} />;
}
