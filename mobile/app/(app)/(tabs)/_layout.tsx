import { Tabs } from "expo-router";

import { tabsFor, type TabKey } from "../../../src/navigation";
import { useSession } from "../../../src/SessionContext";
import { NavigationBar } from "../../../src/ui/TabBar";

const ALL: TabKey[] = ["index", "directory", "organization", "profile"];

/** Material 3 navigation bar. Destinations the user may not use are hidden (usability only). */
export default function TabsLayout() {
  const { me } = useSession();
  const visible = tabsFor(me);
  return (
    <Tabs tabBar={(props) => <NavigationBar {...props} />} screenOptions={{ headerShown: false }}>
      {ALL.map((name) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={visible.includes(name) ? {} : { href: null }}
        />
      ))}
    </Tabs>
  );
}
