import { FailedJobs } from "../../../src/admin/Jobs";
import { Guard } from "../../../src/admin/Guard";

export default function Route() {
  return (
    <Guard permission="jobs.failed.view">
      <FailedJobs />
    </Guard>
  );
}
