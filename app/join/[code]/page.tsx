import InvitePage from '@/components/InvitePage';

export default function Page({ params }: { params: { code: string } }) {
  return <InvitePage code={decodeURIComponent(params.code)} />;
}
