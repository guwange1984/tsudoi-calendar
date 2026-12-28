export type Role = 'admin' | 'member' | 'guest';
export type Status = 'yes' | 'maybe' | 'no' | 'wait';

export type Profile = { id: string; display_name: string; avatar_url: string | null };

export type Circle = {
  id: string;
  name: string;
  color: number;
  notify_channel: string;
  notify_new_event: boolean;
  notify_new_poll: boolean;
  notify_day_before: boolean;
  notify_hour_before: boolean;
  notify_week_before: boolean;
  notify_3days_before: boolean;
  notify_day_of: boolean;
  notify_nudge: boolean;
  /** 推しカードを使うか（0012 より前は undefined） */
  use_cards?: boolean;
};

export type Member = { circle_id: string; user_id: string; role: Role };

export type CircleSecret = {
  circle_id: string;
  invite_code: string;
  invite_exp_days: number;
  invite_expires_at: string | null;
  invite_max_uses: number;
  invite_uses: number;
  webhook_url: string | null;
};

export type EventRow = {
  id: string;
  circle_id: string;
  type: 'event' | 'vc';
  title: string;
  date: string;
  start_time: string | null;
  end_time: string | null;
  place: string;
  description: string;
  capacity: number | null;
  rsvp_by: string | null;
  fee_type: 'none' | 'per' | 'split';
  fee_amount: number;
  fee_expect?: number | null;
  series_id: string | null;
  series_index: number;
  repeat_label: string;
  created_by: string | null;
  slot: number | null;
  audience_all: boolean;
  movie_card_id?: string | null;
  /** 選んだアイコン（0029 より前・未選択は null） */
  icon?: string | null;
  /** 二次会のとき、一次会の予定（0031 より前はない） */
  parent_event_id?: string | null;
};

export type Response = { event_id: string; user_id: string; status: Status; updated_at: string };

export type Poll = {
  id: string;
  circle_id: string;
  kind: 'date' | 'choice';
  title: string;
  description: string;
  multi: boolean;
  deadline: string | null;
  closed: boolean;
  decided_option_id: string | null;
  decided_event_id: string | null;
  created_by: string | null;
  audience_all: boolean;
};

export type PollOption = {
  id: string;
  poll_id: string;
  position: number;
  label: string | null;
  date: string | null;
  start_time: string | null;
  end_time: string | null;
  slot: number | null;
};

export type Vote = { poll_id: string; option_id: string; user_id: string; value: 'o' | 't' | 'x' | 'pick' };

export type Personal = {
  id: string;
  user_id: string;
  title: string;
  date: string;
  start_time: string | null;
  end_time: string | null;
  memo: string;
};

export type Group = { id: string; circle_id: string; owner_id: string; name: string; is_public: boolean };
export type GroupMember = { group_id: string; user_id: string };
export type AudienceRow = { id: string; poll_id?: string; event_id?: string; user_id: string | null; group_id: string | null };
/** 見せる相手の指定。all = サークル全員 */
export type Audience = { all: boolean; users: string[]; groups: string[] };
/** 空き予定（人ごと・日ごと・時間帯ごとに1つ） */
export type Availability = { id: string; user_id: string; date: string; slot: number; value: 'o' | 't' | 'x'; private: boolean };
export type AvailShare = { id: string; availability_id: string; poll_id: string | null; user_id: string | null; group_id: string | null };
export type PollAnswer = { poll_id: string; user_id: string };
/** 日程調整ごとの回答状況（何件中何件に、その日程調整で答えたか） */
export type PollStatus = { poll_id: string; user_id: string; answered: number; total: number };
/** 日程調整ごとの回答（日程調整を見られる人には全員分が見える） */
export type AnswerSlot = { poll_id: string; user_id: string; date: string; slot: number; value: 'o' | 't' | 'x' };

/** 自分のリマインドの設定（本人だけが見られる） */
export type ReminderPrefs = {
  push_enabled: boolean;
  week_before: boolean;
  three_days: boolean;
  day_before: boolean;
  day_of: boolean;
  hour_before: boolean;
  poll_deadline: boolean;
  /** チャットの新しい書き込み（0023 より前はない） */
  chat_push?: boolean;
};

export type Notification = { id: string; circle_id: string; body: string; created_at: string; sent_at: string | null };

export type Data = {
  meId: string;
  profiles: Record<string, Profile>;
  circles: Circle[];
  members: Member[];
  events: EventRow[];
  responses: Response[];
  polls: Poll[];
  options: PollOption[];
  votes: Vote[];
  personal: Personal[];
  groups: Group[];
  groupMembers: GroupMember[];
  pollAudience: AudienceRow[];
  eventAudience: AudienceRow[];
  /** 限定公開のものごとの「見せる相手」全員。キーは 'poll:<id>' / 'event:<id>' */
  audiences: Record<string, string[]>;
  availability: Availability[];
  /** 自分の空きの「見せる相手」 */
  availShares: AvailShare[];
  pollAnswers: PollAnswer[];
  pollStatus: PollStatus[];
  answerSlots: AnswerSlot[];
  prefs: ReminderPrefs;
  /** 見たチュートリアル（0017 より前は null。そのときは端末に記録する） */
  tips: string[] | null;
  cards: MovieCard[];
  cardMarks: CardMark[];
  themes: CardTheme[];
  themeEntries: ThemeEntry[];
  /** 自分の投票だけ */
  themeVotes: ThemeVote[];
  /** 予定ごとの「編集できる人」（0028 より前は空） */
  eventEditors: { event_id: string; user_id: string }[];
  /** 予定ごとのゲスト（0034 より前は空） */
  eventGuests?: { event_id: string; user_id: string }[];
};

export type MovieCard = {
  id: string;
  circle_id: string;
  created_by: string;
  title: string;
  year: number | null;
  country: string;
  genre: string;
  runtime: number | null;
  fun: number | null;
  depth: number | null;
  caution: string;
  point: string;
  for_whom: string;
  where_to_watch: string;
  screened: boolean;
  created_at: string;
  synopsis?: string;
  poster_path?: string | null;
  tmdb_id?: number | null;
};
export type CardMark = { card_id: string; user_id: string; kind: 'want' | 'seen' };
export type CardTheme = {
  id: string;
  circle_id: string;
  created_by: string;
  title: string;
  description: string;
  screening_date: string | null;
  submit_until: string;
  vote_until: string;
  votes_per_person: number;
  decided_card_id: string | null;
  decided_at: string | null;
  created_at: string;
};
export type ThemeEntry = { theme_id: string; card_id: string; added_by: string; created_at: string };
export type ThemeVote = { theme_id: string; card_id: string; user_id: string };
