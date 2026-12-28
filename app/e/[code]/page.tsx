import EventInvitePage from '@/components/EventInvitePage';

export default function Page({ params }: { params: { code: string } }) {
  return <EventInvitePage code={decodeURIComponent(params.code)} />;
}
