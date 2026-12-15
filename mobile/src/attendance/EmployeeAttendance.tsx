/** The Attendance tab of an employee profile: the person's month, with (for people who may manage
 * attendance) adding a record and asking for a correction on their behalf. */
import { attendanceEmployeeHistory, attendanceMyToday, type Employee } from "@orgflow/api-client";
import { Plus } from "lucide-react-native";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { call, useLoad, type Outcome } from "../admin/api";
import { attendanceAccess } from "../features";
import { useSession } from "../SessionContext";
import { t } from "../strings";
import { space } from "../theme";
import { Button, ErrorText, Skeleton } from "../ui";
import { MonthView } from "./MonthView";
import { CORRECTION_WINDOW_DAYS, daysBetween, type Day, type History, type Today } from "./model";

export function EmployeeAttendance({ employee }: { employee: Employee }) {
  const { me } = useSession();
  const access = attendanceAccess(me);
  const today = useLoad(() => call(attendanceMyToday()), "emp-today");
  const info = (today.data as unknown as Today | null) ?? null;
  const [version, setVersion] = useState(0);
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) setVersion((v) => v + 1);
      seen.current = true;
    }, []),
  );

  const go = (params: Record<string, string>) =>
    router.push({
      pathname: "/attendance/correction/new",
      params: { employee: employee.id, name: employee.full_name, ...params },
    });

  const actions = (day: Day) =>
    access.manageCorrections &&
    info &&
    day.date <= info.date &&
    daysBetween(day.date, info.date) <= CORRECTION_WINDOW_DAYS ? (
      <Button
        label={t("attEmployeeRequest")}
        kind="outlined"
        onPress={() => go({ date: day.date, mode: "correction" })}
        testID="att-employee-request"
      />
    ) : null;

  return (
    <View style={styles.gap} testID="att-employee">
      {access.manage && me?.employee?.id !== employee.id ? (
        // BR-41, BR-63: nobody adds a record for themself; their own days change by correction.
        <Button
          label={t("attEmployeeAddRecord")}
          kind="tonal"
          icon={Plus}
          onPress={() => go({ mode: "record" })}
          testID="att-employee-add-record"
        />
      ) : null}
      {info ? (
        <MonthView
          load={async (month) =>
            (await call(
              attendanceEmployeeHistory({ path: { employee_id: employee.id }, query: { month } }),
            )) as unknown as Outcome<History>
          }
          scope={`${employee.id}|${version}`}
          zone={info.time_zone}
          today={info.date}
          actions={actions}
        />
      ) : today.failed ? (
        <ErrorText>{t("attLoadFailed")}</ErrorText>
      ) : (
        <Skeleton height={120} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({ gap: { gap: space.lg } });
