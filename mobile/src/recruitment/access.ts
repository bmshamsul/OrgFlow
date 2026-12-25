/** What the signed-in user may open in Recruitment on the phone (usability only: the server
 * enforces every call). HR (``recruitment.hiring.manage``) reads openings and candidates; an
 * interviewer (``recruitment.interview.conduct``) sees their own interviews and the candidates of
 * them. Position requests are decided in Approvals like any other request. */
import type { Me } from "@orgflow/api-client";

import { featureOn } from "../features";
import { can } from "../session";

export type RecruitmentAccess = {
  openings: boolean;
  candidates: boolean;
  interviews: boolean;
  any: boolean;
};

export function recruitmentAccess(me: Me | null): RecruitmentAccess {
  const manage = can(me, "recruitment.hiring.manage");
  const interview = can(me, "recruitment.interview.conduct");
  const a = {
    openings: featureOn(me, "recruitment.openings") && manage,
    candidates: featureOn(me, "recruitment.candidates") && (manage || interview),
    interviews: featureOn(me, "recruitment.interviews") && interview,
  };
  return { ...a, any: a.openings || a.candidates || a.interviews };
}
