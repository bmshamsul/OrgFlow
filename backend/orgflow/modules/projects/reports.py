"""The project report (RPT-07): projects by status with progress and overdue tasks, and the
workload per person."""

import csv
import io
from typing import Any

from orgflow.common.tabular import csv_cell

STATUS_ORDER = ("planned", "active", "on_hold", "completed", "cancelled")


def to_csv(report: dict[str, Any], kind: str) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    if kind == "workload":
        writer.writerow(["Person", "Open tasks", "Done tasks", "Overdue tasks"])
        for row in report["workload"]:
            writer.writerow([csv_cell(row["name"]), row["open"], row["done"], row["overdue"]])
        return buffer.getvalue()
    writer.writerow(
        ["Code", "Project", "Status", "Owner", "Due", "Tasks", "Done", "Overdue", "Progress %"]
    )
    for row in report["projects"]:
        writer.writerow(
            [
                csv_cell(row["code"]),
                csv_cell(row["name"]),
                row["status"],
                csv_cell(row["owner"]),
                row["due_on"] or "",
                row["tasks_total"],
                row["tasks_done"],
                row["tasks_overdue"],
                row["progress"],
            ]
        )
    return buffer.getvalue()
