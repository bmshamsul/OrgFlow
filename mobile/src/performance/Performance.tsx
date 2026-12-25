/** Performance reviews on the phone: an employee's own reviews (self review, results,
 * acknowledgement) and a reviewer's team reviews (manager and sign-off steps). HR's cycle
 * administration is on the web. One review screen serves both: the server says which step the
 * signed-in person writes (``can.write_step``) and which submitted steps they may read. */
import { router, useLocalSearchParams } from "expo-router";
import { ClipboardCheck, Users } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { errorText, fieldErrors, useLoad, type Outcome } from "../admin/api";
import { useFeed } from "../admin/paging";
import { momentText } from "../comm/model";
import { dayText } from "../payroll/model";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorText,
  ListGroup,
  ListRow,
  Notice,
  Screen,
  SectionCard,
  SegmentedControl,
  SkeletonRows,
  StatusPill,
  TextField,
  Txt,
} from "../ui";
import {
  PAGE_SIZE,
  loadAssignedReviews,
  loadMyReviews,
  loadReview,
  saveDraft,
  submitStep,
} from "./api";
import {
  isMyTurn,
  labelOf,
  writingStep,
  type Draft,
  type RatingRow,
  type ReviewDetail,
  type ReviewRow,
  type ScalePoint,
  type Step,
  type Submission,
} from "./model";

const zoneOf = (me: ReturnType<typeof useSession>["me"]) => me?.organization?.timezone ?? "UTC";

const tone = (status: string) =>
  status === "acknowledged"
    ? "success"
    : status === "released" || status === "ready"
      ? "info"
      : "warning";

const titleOf = (step: Step) =>
  step === "self"
    ? t("perfSelfTitle")
    : step === "manager"
      ? t("perfManagerTitle")
      : step === "signoff"
        ? t("perfSignoffTitle")
        : t("perfAckTitle");

// --- the lists --------------------------------------------------------------------------------

function ReviewRows({
  rows,
  team,
}: {
  rows: ReviewRow[];
  /** Team rows name the person; own rows name the cycle. */
  team: boolean;
}) {
  return (
    <ListGroup>
      {rows.map((r) => (
        <ListRow
          key={r.id}
          icon={team ? Users : ClipboardCheck}
          title={team ? r.employee.name : r.cycle.name}
          subtitle={[
            team ? r.cycle.name : null,
            r.status_label,
            r.due ? t("perfDue", { date: dayText(r.due) }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          trailing={
            team && isMyTurn(r) ? (
              <StatusPill label={t("perfYourTurn")} tone="info" />
            ) : (
              <StatusPill label={r.status_label} tone={tone(r.status)} />
            )
          }
          onPress={() => router.push(`/performance/review/${r.id}`)}
          testID={`review-${r.id}`}
        />
      ))}
    </ListGroup>
  );
}

function ListBody({
  feed,
  empty,
  team,
}: {
  feed: ReturnType<typeof useFeed<ReviewRow, number>>;
  empty: string;
  team: boolean;
}) {
  if (feed.loading) return <SkeletonRows count={3} />;
  if (feed.failed)
    return (
      <View style={styles.pad}>
        <ErrorText>{t("loadFailed")}</ErrorText>
        <Button label={t("retry")} kind="outlined" onPress={feed.reload} />
      </View>
    );
  if (feed.rows.length === 0) return <EmptyState icon={ClipboardCheck} title={empty} />;
  return (
    <>
      <ReviewRows rows={feed.rows} team={team} />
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
  );
}

const pager =
  (load: (page: number) => Promise<Outcome<{ count: number; results: ReviewRow[] }>>) =>
  async (cursor: number | null) => {
    const number = cursor ?? 1;
    const result = await load(number);
    if (!result.ok) return result;
    const next = number * PAGE_SIZE < result.data.count ? number + 1 : null;
    return {
      ok: true as const,
      data: { rows: result.data.results, next, count: result.data.count },
    };
  };

export function MyReviewsScreen() {
  const feed = useFeed<ReviewRow, number>(pager(loadMyReviews), "my-reviews");
  return (
    <Screen
      title={t("perfMine")}
      testID="performance-mine"
      refreshing={false}
      onRefresh={feed.reload}
    >
      <SectionCard padded={false}>
        <ListBody feed={feed} empty={t("perfNoMine")} team={false} />
      </SectionCard>
    </Screen>
  );
}

export function TeamReviewsScreen() {
  const [waiting, setWaiting] = useState(true);
  const feed = useFeed<ReviewRow, number>(
    pager((page) => loadAssignedReviews(page, waiting)),
    `team-reviews-${waiting}`,
  );
  return (
    <Screen
      title={t("perfTeam")}
      testID="performance-team"
      refreshing={false}
      onRefresh={feed.reload}
    >
      <SegmentedControl
        segments={[
          { key: "waiting", label: t("perfWaiting"), testID: "team-waiting" },
          { key: "all", label: t("perfAll"), testID: "team-all" },
        ]}
        value={waiting ? "waiting" : "all"}
        onChange={(key) => setWaiting(key === "waiting")}
      />
      <SectionCard padded={false}>
        <ListBody feed={feed} empty={waiting ? t("perfNoTeamWaiting") : t("perfNoTeam")} team />
      </SectionCard>
    </Screen>
  );
}

// --- one review -------------------------------------------------------------------------------

export function ReviewScreen() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const load = useLoad(() => loadReview(id), `review-${id}`);
  // What the server answered to the last save or submit replaces the loaded review.
  const [fresh, setFresh] = useState<ReviewDetail | null>(null);
  const review = fresh ?? load.data;
  return (
    <Screen
      title={t("perfReview")}
      testID="performance-review"
      refreshing={false}
      onRefresh={() => {
        setFresh(null);
        load.reload();
      }}
    >
      {load.loading && !review ? (
        <SkeletonRows count={4} />
      ) : !review ? (
        <ErrorText>{t("loadFailed")}</ErrorText>
      ) : (
        <ReviewBody review={review} onChange={setFresh} />
      )}
    </Screen>
  );
}

function ReviewBody({
  review,
  onChange,
}: {
  review: ReviewDetail;
  onChange: (next: ReviewDetail) => void;
}) {
  const { me } = useSession();
  const step = writingStep(review);
  const zone = zoneOf(me);
  const waiting = review.waiting_on;
  const [done, setDone] = useState<string | null>(null);
  return (
    <>
      {done ? <Notice testID="review-done">{done}</Notice> : null}
      <View style={styles.head}>
        <Txt variant="sectionTitle" accessibilityRole="header">
          {review.employee.name}
        </Txt>
        <Txt variant="body" tone="secondary">
          {[review.employee.job_title, review.employee.department].filter(Boolean).join(" · ")}
        </Txt>
        <Txt variant="secondary" tone="secondary">
          {review.cycle.name}
        </Txt>
        <View style={styles.row}>
          <StatusPill label={review.status_label} tone={tone(review.status)} />
          {review.due ? (
            <Txt variant="caption" tone="secondary">
              {t("perfDue", { date: dayText(review.due) })}
            </Txt>
          ) : null}
        </View>
      </View>
      {step === null && waiting && review.status !== "acknowledged" ? (
        <Notice testID="review-waiting">
          {waiting.person
            ? t("perfWaitingOn", { name: waiting.person.name })
            : t("perfWaitingOnRole")}
        </Notice>
      ) : null}
      {step === null && review.cycle.status === "closed" && review.status !== "acknowledged" ? (
        <Notice>{t("perfStatusClosed")}</Notice>
      ) : null}
      {review.submissions.map((s) => (
        <SubmissionCard
          key={s.step}
          submission={s}
          scale={review.scale}
          zone={zone}
          // The employee's own words, when a reviewer reads them.
          title={
            s.step === "self" && !review.my_roles.includes("employee")
              ? t("perfOwnSelfRead", { name: review.employee.name })
              : titleOf(s.step)
          }
        />
      ))}
      {step === null &&
      review.my_roles.includes("employee") &&
      ["manager_review", "signoff", "ready"].includes(review.status) ? (
        <Txt variant="caption" tone="secondary">
          {t("perfHidden")}
        </Txt>
      ) : null}
      {step ? (
        <StepForm
          key={step}
          review={review}
          step={step}
          onSent={(next, text) => {
            setDone(text);
            onChange(next);
          }}
        />
      ) : null}
    </>
  );
}

function SubmissionCard({
  submission: s,
  scale,
  zone,
  title,
}: {
  submission: Submission;
  scale: ScalePoint[];
  zone: string;
  title: string;
}) {
  return (
    <SectionCard title={title} testID={`submission-${s.step}`}>
      <Txt variant="caption" tone="secondary">
        {t("perfSubmittedBy", { name: s.author_name, date: momentText(s.submitted_at, zone) })}
      </Txt>
      {(s.ratings ?? []).map((r) => (
        <View key={r.competency_id} style={styles.block}>
          <Txt variant="label">{r.name}</Txt>
          <Txt variant="body" accessibilityLabel={ratingSpeech(r.name ?? "", r.rating, scale)}>
            {r.rating
              ? t("perfRatingValue", { value: r.rating, label: labelOf(scale, r.rating) })
              : t("perfNotRated")}
          </Txt>
          {r.comment ? (
            <Txt variant="secondary" tone="secondary">
              {r.comment}
            </Txt>
          ) : null}
        </View>
      ))}
      {s.overall_rating ? (
        <Txt variant="label" testID={`overall-${s.step}`}>
          {t("perfOverallValue", {
            value: s.overall_rating,
            label: labelOf(scale, s.overall_rating),
          })}
        </Txt>
      ) : null}
      {s.agree !== null && s.agree !== undefined ? (
        <Txt variant="label">{s.agree ? t("perfAgreed") : t("perfDisagreed")}</Txt>
      ) : null}
      {s.comments ? (
        <View style={styles.block}>
          <Txt variant="label">{t("perfComments")}</Txt>
          <Txt variant="body">{s.comments}</Txt>
        </View>
      ) : null}
      {s.goals ? (
        <View style={styles.block}>
          <Txt variant="label">{t("perfGoals")}</Txt>
          <Txt variant="body">{s.goals}</Txt>
        </View>
      ) : null}
    </SectionCard>
  );
}

const ratingSpeech = (name: string, value: number | null, scale: ScalePoint[]) =>
  value
    ? `${name}: ${t("perfRatingValue", { value, label: labelOf(scale, value) })}`
    : `${name}: ${t("perfNotRated")}`;

/** A 1 to 5 choice with the scale's label for the chosen number written below it. */
function RatingInput({
  name,
  value,
  scale,
  onChange,
  testPrefix,
}: {
  name: string;
  value: number | null;
  scale: ScalePoint[];
  onChange: (value: number) => void;
  testPrefix: string;
}) {
  return (
    <View style={styles.block} accessibilityLabel={t("perfRate", { name })}>
      <SegmentedControl
        segments={scale.map((s) => ({
          key: String(s.value),
          label: String(s.value),
          testID: `${testPrefix}-${s.value}`,
        }))}
        value={value ? String(value) : ""}
        onChange={(key) => onChange(Number(key))}
      />
      <Txt variant="caption" tone="secondary" accessibilityLiveRegion="polite">
        {value ? labelOf(scale, value) : t("perfNotRated")}
      </Txt>
    </View>
  );
}

function StepForm({
  review,
  step,
  onSent,
}: {
  review: ReviewDetail;
  step: Step;
  onSent: (next: ReviewDetail, text: string) => void;
}) {
  const saved: Draft = review.drafts?.[step] ?? {};
  const hasRatings = step === "self" || step === "manager";
  const [ratings, setRatings] = useState<Record<string, RatingRow>>(() => {
    const out: Record<string, RatingRow> = {};
    for (const c of review.competencies) {
      const found = saved.ratings?.find((r) => r.competency_id === c.id);
      out[c.id] = {
        competency_id: c.id,
        rating: found?.rating ?? null,
        comment: found?.comment ?? "",
      };
    }
    return out;
  });
  const [comments, setComments] = useState(saved.comments ?? "");
  const [goals, setGoals] = useState(saved.goals ?? "");
  const [overall, setOverall] = useState<number | null>(saved.overall_rating ?? null);
  const [agree, setAgree] = useState<boolean | null>(saved.agree ?? null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failure, setFailure] = useState<Outcome<unknown> | null>(null);
  const [problem, setProblem] = useState<{ field: string; text: string } | null>(null);

  const body = (): Draft => {
    const out: Draft = {};
    if (hasRatings)
      out.ratings = review.competencies
        .map((c) => ratings[c.id])
        .filter((r): r is RatingRow => Boolean(r) && (r.rating !== null || r.comment !== ""))
        .map((r) => ({ competency_id: r.competency_id, rating: r.rating, comment: r.comment }));
    out.comments = comments;
    if (step === "self") out.goals = goals;
    if (step === "manager") out.overall_rating = overall;
    if (step === "acknowledge") out.agree = agree;
    return out;
  };

  const missing = (): { field: string; text: string } | null => {
    if (hasRatings && review.competencies.some((c) => !ratings[c.id]?.rating))
      return { field: "ratings", text: t("perfNeedRatings") };
    if (step === "manager" && overall === null)
      return { field: "overall_rating", text: t("perfNeedOverall") };
    if (step === "acknowledge" && agree === null)
      return { field: "agree", text: t("perfNeedAgree") };
    return null;
  };

  const run = async (send: boolean) => {
    setBusy(true);
    setMessage(null);
    setFailure(null);
    const result = await (send ? submitStep : saveDraft)(review.id, step, body());
    setBusy(false);
    setAsking(false);
    if (!result.ok) return setFailure(result);
    setProblem(null);
    // A send changes the review (the form goes away); a draft keeps the screen as it is.
    if (send)
      onSent(result.data, step === "acknowledge" ? t("perfAcknowledged") : t("perfSubmitted"));
    else setMessage(t("perfDraftSaved"));
  };

  const ask = () => {
    const found = missing();
    setProblem(found);
    if (found) return;
    setAsking(true);
  };

  const errors = fieldErrors(failure);
  const submitLabel =
    step === "self"
      ? t("perfSubmitSelf")
      : step === "manager"
        ? t("perfSubmitManager")
        : step === "signoff"
          ? t("perfSubmitSignoff")
          : t("perfAcknowledge");
  const acknowledging = step === "acknowledge";

  return (
    <View style={styles.form} testID={`step-form-${step}`}>
      <Txt variant="sectionTitle" accessibilityRole="header">
        {titleOf(step)}
      </Txt>
      {hasRatings ? (
        <>
          <Txt variant="caption" tone="secondary">
            {review.scale.map((s) => `${s.value} ${s.label}`).join(" · ")}
          </Txt>
          {review.competencies.map((c) => (
            <SectionCard key={c.id} title={c.name}>
              {c.description ? (
                <Txt variant="caption" tone="secondary">
                  {c.description}
                </Txt>
              ) : null}
              <RatingInput
                name={c.name}
                value={ratings[c.id]?.rating ?? null}
                scale={review.scale}
                testPrefix={`rate-${c.name}`}
                onChange={(value) =>
                  setRatings((all) => ({
                    ...all,
                    [c.id]: { ...(all[c.id] as RatingRow), rating: value },
                  }))
                }
              />
              <TextField
                label={t("perfCommentFor", { name: c.name })}
                value={ratings[c.id]?.comment ?? ""}
                onChangeText={(text) =>
                  setRatings((all) => ({
                    ...all,
                    [c.id]: { ...(all[c.id] as RatingRow), comment: text },
                  }))
                }
                multiline
                maxLength={1000}
                testID={`comment-${c.name}`}
              />
            </SectionCard>
          ))}
        </>
      ) : null}
      {step === "manager" ? (
        <SectionCard title={t("perfOverall")}>
          <RatingInput
            name={t("perfOverall")}
            value={overall}
            scale={review.scale}
            testPrefix="overall"
            onChange={setOverall}
          />
        </SectionCard>
      ) : null}
      {acknowledging ? (
        <SectionCard title={t("perfAgree")}>
          <SegmentedControl
            segments={[
              { key: "yes", label: t("perfAgreeYes"), testID: "agree-yes" },
              { key: "no", label: t("perfAgreeNo"), testID: "agree-no" },
            ]}
            value={agree === null ? "" : agree ? "yes" : "no"}
            onChange={(key) => setAgree(key === "yes")}
          />
        </SectionCard>
      ) : null}
      <TextField
        label={
          acknowledging
            ? t("perfAckComments")
            : step === "signoff"
              ? t("perfSignoffComments")
              : t("perfComments")
        }
        value={comments}
        onChangeText={setComments}
        multiline
        maxLength={4000}
        testID="review-comments"
        error={errors.comments}
      />
      {step === "self" ? (
        <TextField
          label={t("perfGoals")}
          value={goals}
          onChangeText={setGoals}
          multiline
          maxLength={4000}
          testID="review-goals"
          error={errors.goals}
        />
      ) : null}
      {problem ? <ErrorText testID="review-problem">{problem.text}</ErrorText> : null}
      {failure && !failure.ok ? (
        <ErrorText testID="review-error">
          {errors.ratings ?? errors.overall_rating ?? errors.agree ?? errorText(failure)}
        </ErrorText>
      ) : null}
      {message ? <Notice testID="review-message">{message}</Notice> : null}
      <Button
        label={t("perfSaveDraft")}
        kind="outlined"
        busy={busy}
        onPress={() => void run(false)}
        testID="review-draft"
      />
      <Button label={submitLabel} busy={busy} onPress={ask} testID="review-submit" />
      <ConfirmDialog
        visible={asking}
        title={acknowledging ? t("perfConfirmAckTitle") : t("perfConfirmTitle")}
        body={acknowledging ? t("perfConfirmAckBody") : t("perfConfirmBody")}
        confirmLabel={acknowledging ? t("perfAcknowledge") : t("perfSend")}
        busy={busy}
        onConfirm={() => void run(true)}
        onCancel={() => setAsking(false)}
        testID="review-confirm"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { padding: space.lg, gap: space.md },
  head: { gap: space.xs },
  row: { flexDirection: "row", alignItems: "center", gap: space.md },
  block: { gap: space.xs },
  form: { gap: space.md },
});
