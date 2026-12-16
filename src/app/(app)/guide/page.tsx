import HelpView from "@/components/help/HelpView";

export default async function HelpPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
  const { tab } = await searchParams;
  return <HelpView initialTab={tab} />;
}
