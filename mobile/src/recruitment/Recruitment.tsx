/** Recruitment on the phone: HR reads openings and candidates (everything that changes them is on
 * the web) and an interviewer fills in their own scorecard. */
import { router, useLocalSearchParams } from "expo-router";
import { Briefcase, ClipboardCheck, Users } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, useLoad } from "../admin/api";
import { useFeed } from "../admin/paging";
import { momentText } from "../comm/model";
import { openAttachment } from "../files";
import { useParamSearch } from "../paramState";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  Screen,
  SearchField,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  StatusPill,
  TextField,
  Txt,
} from "../ui";
import { dayText } from "../payroll/model";
import {
  PAGE_SIZE,
  loadCandidate,
  loadCandidates,
  loadMyInterviews,
  loadOpening,
  loadOpeningCandidates,
  loadOpenings,
  saveScorecard,
} from "./api";
import type { Candidate, Interview, Opening } from "./model";

const zoneOf = (me: ReturnType<typeof useSession>["me"]) => me?.organization?.timezone ?? "UTC";
const statusTone = (status: string) =>
  status === "published" ? "success" : status === "closed" ? "neutral" : "warning";
const statusLabel = (status: string) =>
  status === "published"
    ? t("recStatusPublished")
    : status === "closed"
      ? t("recStatusClosed")
      : t("recStatusDraft");

// --- openings (HR, read only) ---------------------------------------------------------------------

export function OpeningsScreen() {
  const feed = useFeed<Opening, number>(async (cursor) => {
    const number = cursor ?? 1;
    const result = await loadOpenings(number);
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, "openings");
  return (
    <Screen
      title={t("recOpenings")}
      testID="recruitment-openings"
      refreshing={false}
      onRefresh={feed.reload}
    >
      <Notice>{t("recWebOnly")}</Notice>
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={Briefcase} title={t("recNoOpenings")} />
        ) : (
          <>
            <ListGroup>
              {feed.rows.map((o) => (
                <ListRow
                  key={o.id}
                  icon={Briefcase}
                  title={o.title}
                  subtitle={`${o.department.name} · ${t("recCandidateCount", { count: o.candidate_count })}`}
                  trailing={
                    <StatusPill label={statusLabel(o.status)} tone={statusTone(o.status)} />
                  }
                  onPress={() => router.push(`/recruitment/opening/${o.id}`)}
                  testID={`opening-${o.id}`}
                />
              ))}
            </ListGroup>
            {feed.hasMore ? (
              <View style={styles.pad}>
                <Button
                  label={t("loadMore")}
                  kind="outlined"
                  busy={feed.loadingMore}
                  onPress={feed.more}
                />
              </View>
            ) : null}
          </>
        )}
      </SectionCard>
    </Screen>
  );
}

export function OpeningScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const opening = useLoad(() => loadOpening(id), `opening-${id}`);
  const people = useLoad(() => loadOpeningCandidates(id, false), `opening-people-${id}`);
  const found = opening.data;
  return (
    <Screen
      title={found?.title ?? t("recOpenings")}
      testID="recruitment-opening"
      refreshing={false}
      onRefresh={() => {
        opening.reload();
        people.reload();
      }}
    >
      {opening.loading ? (
        <SkeletonRows count={3} />
      ) : !found ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : (
        <>
          <SectionCard padded={false}>
            <ListGroup>
              <ListRow
                title={t("status")}
                trailing={
                  <StatusPill label={statusLabel(found.status)} tone={statusTone(found.status)} />
                }
              />
              <ListRow title={t("recDepartment")} value={found.department.name} />
              <ListRow title={t("recOffice")} value={found.branch?.name ?? ""} showEmptyValue />
              <ListRow title={t("recLocation")} value={found.location_text} showEmptyValue />
              <ListRow
                title={t("recClosing", { date: "" }).trim()}
                value={found.closing_date ? dayText(found.closing_date) : ""}
                showEmptyValue
              />
            </ListGroup>
          </SectionCard>
          {found.description ? (
            <SectionCard title={t("recDescription")}>
              <Txt variant="body">{found.description}</Txt>
            </SectionCard>
          ) : null}
          <SectionCard title={t("recCandidates")} padded={false}>
            {people.loading ? (
              <SkeletonRows count={2} />
            ) : (
              <ListGroup>
                {(people.data ?? []).map((c) => (
                  <ListRow
                    key={c.id}
                    icon={Users}
                    title={c.name}
                    subtitle={c.stage.name}
                    onPress={() => router.push(`/recruitment/candidate/${c.id}`)}
                    testID={`candidate-${c.id}`}
                  />
                ))}
              </ListGroup>
            )}
            {!people.loading && (people.data ?? []).length === 0 ? (
              <EmptyState icon={Users} title={t("recNoCandidates")} />
            ) : null}
          </SectionCard>
          <Notice>{t("recWebOnly")}</Notice>
        </>
      )}
    </Screen>
  );
}

// --- candidates -----------------------------------------------------------------------------------

export function CandidatesScreen() {
  const [q, setQ] = useParamSearch("q");
  const feed = useFeed<Candidate, number>(async (cursor) => {
    const number = cursor ?? 1;
    const result = await loadCandidates(number, q);
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return { ok: true, data: { rows: result.data.results, next, count: result.data.count } };
  }, `candidates-${q}`);
  return (
    <Screen
      title={t("recCandidates")}
      testID="recruitment-candidates"
      refreshing={false}
      onRefresh={feed.reload}
    >
      <SearchField placeholder={t("recSearch")} value={q} onChangeText={setQ} />
      <SectionCard padded={false}>
        {feed.loading ? (
          <SkeletonRows count={3} />
        ) : feed.failed ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
          </View>
        ) : feed.rows.length === 0 ? (
          <EmptyState icon={Users} title={t("recNoCandidates")} />
        ) : (
          <>
            <ListGroup>
              {feed.rows.map((c) => (
                <ListRow
                  key={c.id}
                  icon={Users}
                  title={c.name || t("recAnonymous")}
                  subtitle={`${c.opening.title} · ${c.stage.name}`}
                  onPress={() => router.push(`/recruitment/candidate/${c.id}`)}
                  testID={`candidate-${c.id}`}
                />
              ))}
            </ListGroup>
            {feed.hasMore ? (
              <View style={styles.pad}>
                <Button
                  label={t("loadMore")}
                  kind="outlined"
                  busy={feed.loadingMore}
                  onPress={feed.more}
                />
              </View>
            ) : null}
          </>
        )}
      </SectionCard>
    </Screen>
  );
}

export function CandidateScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const { me } = useSession();
  const found = useLoad(() => loadCandidate(id), `candidate-${id}`);
  const c = found.data;
  const full = c?.level === "manage";
  const zone = zoneOf(me);
  return (
    <Screen
      title={c?.name || t("recCandidates")}
      testID="recruitment-candidate"
      refreshing={false}
      onRefresh={found.reload}
    >
      {found.loading ? (
        <SkeletonRows count={4} />
      ) : !c ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : (
        <>
          {c.anonymized ? <Notice>{t("recAnonymous")}</Notice> : null}
          <SectionCard padded={false}>
            <ListGroup>
              <ListRow title={t("recStage")} value={c.stage.name} />
              <ListRow title={t("recOpenings")} value={c.opening.title} />
              {full ? (
                <>
                  <ListRow title={t("recEmail")} value={c.email} showEmptyValue />
                  <ListRow title={t("recPhone")} value={c.phone} showEmptyValue />
                  <ListRow title={t("recSource")} value={c.source} showEmptyValue />
                  <ListRow title={t("recApplied")} value={dayText(c.created_at)} />
                </>
              ) : null}
            </ListGroup>
          </SectionCard>
          {c.cover_note ? (
            <SectionCard title={t("recCoverNote")}>
              <Txt variant="body">{c.cover_note}</Txt>
            </SectionCard>
          ) : null}
          <SectionCard title={t("recCv")} padded={false}>
            {c.cv && c.cv.length > 0 ? (
              <ListGroup>
                {c.cv.map((file) => (
                  <ListRow
                    key={file.id}
                    title={file.name}
                    onPress={() => void openAttachment(file)}
                    testID={`cv-${file.id}`}
                  />
                ))}
              </ListGroup>
            ) : (
              <View style={styles.pad}>
                <Txt variant="body" tone="secondary">
                  {t("recNoCv")}
                </Txt>
              </View>
            )}
          </SectionCard>
          {c.interviews && c.interviews.length > 0 ? (
            <SectionCard title={t("recInterviewsOfCandidate")} padded={false}>
              <ListGroup>
                {c.interviews.map((i) => (
                  <ListRow
                    key={i.id}
                    icon={ClipboardCheck}
                    title={momentText(i.scheduled_at, zone)}
                    subtitle={i.place}
                    value={`${i.scorecards.filter((s) => s.submitted_at).length}/${i.scorecards.length}`}
                  />
                ))}
              </ListGroup>
            </SectionCard>
          ) : null}
          {full && c.history && c.history.length > 0 ? (
            <SectionCard title={t("recHistory")} padded={false}>
              <ListGroup>
                {c.history.map((h, index) => (
                  <ListRow
                    key={index}
                    title={h.from_stage ? `${h.from_stage} → ${h.to_stage}` : h.to_stage}
                    subtitle={`${dayText(h.at)} · ${h.by_name}${h.note ? ` · ${h.note}` : ""}`}
                  />
                ))}
              </ListGroup>
            </SectionCard>
          ) : null}
          {full ? <Notice>{t("recWebOnly")}</Notice> : null}
        </>
      )}
    </Screen>
  );
}

// --- interviews and the scorecard -----------------------------------------------------------------

export function InterviewsScreen() {
  const { me } = useSession();
  const list = useLoad(loadMyInterviews, "my-interviews");
  const zone = zoneOf(me);
  return (
    <Screen
      title={t("recInterviews")}
      testID="recruitment-interviews"
      refreshing={false}
      onRefresh={list.reload}
    >
      <SectionCard padded={false}>
        {list.loading ? (
          <SkeletonRows count={3} />
        ) : list.failed && !list.data ? (
          <View style={styles.pad}>
            <ErrorText>{t("loadFailed")}</ErrorText>
            <Button label={t("retry")} kind="outlined" onPress={list.reload} />
          </View>
        ) : (list.data ?? []).length === 0 ? (
          <EmptyState icon={ClipboardCheck} title={t("recNoInterviews")} />
        ) : (
          <ListGroup>
            {(list.data ?? []).map((i) => {
              const mine = i.scorecards.find((s) => s.mine);
              return (
                <ListRow
                  key={i.id}
                  icon={ClipboardCheck}
                  title={i.candidate.name}
                  subtitle={`${i.opening.title} · ${momentText(i.scheduled_at, zone)}`}
                  trailing={
                    <StatusPill
                      label={mine?.submitted_at ? t("recSubmittedAlready") : t("recOpenScorecard")}
                      tone={mine?.submitted_at ? "success" : "info"}
                    />
                  }
                  onPress={() => router.push(`/recruitment/scorecard/${i.id}`)}
                  testID={`interview-${i.id}`}
                />
              );
            })}
          </ListGroup>
        )}
      </SectionCard>
    </Screen>
  );
}

export function ScorecardScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const list = useLoad(loadMyInterviews, "my-interviews");
  const interview = (list.data ?? []).find((i) => i.id === id);
  return (
    <Screen title={t("recScorecard")} testID="recruitment-scorecard" refreshing={false}>
      {list.loading ? (
        <SkeletonRows count={4} />
      ) : !interview ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : (
        <ScorecardForm key={interview.id} interview={interview} />
      )}
    </Screen>
  );
}

function ScorecardForm({ interview }: { interview: Interview }) {
  const mine = interview.scorecards.find((s) => s.mine);
  const locked = Boolean(mine?.submitted_at);
  const [ratings, setRatings] = useState<Record<string, number>>(mine?.ratings ?? {});
  const [recommendation, setRecommendation] = useState(mine?.recommendation ?? "");
  const [note, setNote] = useState(mine?.note ?? "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const others = interview.scorecards.filter((s) => !s.mine);
  const send = async (submit: boolean) => {
    if (submit && interview.criteria.some((c) => !ratings[c]))
      return setMessage({ text: t("recNeedRatings"), ok: false });
    if (submit && !recommendation)
      return setMessage({ text: t("recNeedRecommendation"), ok: false });
    setBusy(true);
    setMessage(null);
    const result = await saveScorecard(interview.id, { ratings, recommendation, note, submit });
    setBusy(false);
    if (!result.ok) return setMessage({ text: errorText(result), ok: false });
    setMessage({ text: submit ? t("recSubmitted") : t("recSaved"), ok: true });
    if (submit) router.back();
  };
  return (
    <>
      <Txt variant="sectionTitle">{interview.candidate.name}</Txt>
      <Txt variant="body" tone="secondary">
        {interview.opening.title}
      </Txt>
      {locked ? <Notice>{t("recLocked")}</Notice> : null}
      {interview.criteria.map((criterion) => (
        <SectionCard key={criterion} title={t("recRatingFor", { criterion })}>
          <SegmentedControl
            segments={[1, 2, 3, 4, 5].map((n) => ({
              key: String(n),
              label: String(n),
              testID: `rate-${criterion}-${n}`,
            }))}
            value={String(ratings[criterion] ?? "")}
            onChange={(key) => {
              if (!locked) setRatings({ ...ratings, [criterion]: Number(key) });
            }}
          />
        </SectionCard>
      ))}
      <SectionCard title={t("recRecommendation")}>
        <SegmentedControl
          segments={[
            { key: "hire", label: t("recHire"), testID: "rec-hire" },
            { key: "maybe", label: t("recMaybe"), testID: "rec-maybe" },
            { key: "no", label: t("recNo"), testID: "rec-no" },
          ]}
          value={recommendation}
          onChange={(key) => {
            if (!locked) setRecommendation(key);
          }}
        />
      </SectionCard>
      <TextField
        label={t("recNote")}
        value={note}
        onChangeText={setNote}
        editable={!locked}
        multiline
        maxLength={2000}
        testID="scorecard-note"
      />
      {message ? (
        message.ok ? (
          <Notice testID="scorecard-message">{message.text}</Notice>
        ) : (
          <ErrorText testID="scorecard-error">{message.text}</ErrorText>
        )
      ) : null}
      {locked ? null : (
        <>
          <Button
            label={t("recSaveDraft")}
            kind="outlined"
            busy={busy}
            onPress={() => void send(false)}
            testID="scorecard-draft"
          />
          <Button
            label={t("recSubmit")}
            busy={busy}
            onPress={() => void send(true)}
            testID="scorecard-submit"
          />
        </>
      )}
      {others.length > 0 ? (
        <SectionCard title={t("recOthers")} padded={false}>
          {locked ? null : (
            <View style={styles.pad}>
              <Txt variant="caption" tone="secondary">
                {t("recOthersHidden")}
              </Txt>
            </View>
          )}
          <ListGroup>
            {others.map((s) => (
              <ListRow
                key={s.id}
                title={s.interviewer.name}
                subtitle={
                  s.submitted_at && s.ratings
                    ? Object.entries(s.ratings)
                        .map(([name, value]) => `${name} ${value}`)
                        .join(" · ")
                    : t("recPending")
                }
              />
            ))}
          </ListGroup>
        </SectionCard>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
});
