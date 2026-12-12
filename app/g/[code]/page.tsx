import GroupInvitePage from '@/components/GroupInvitePage';

export default function Page({ params }: { params: { code: string } }) {
  return <GroupInvitePage code={decodeURIComponent(params.code)} />;
}
