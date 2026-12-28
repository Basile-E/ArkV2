import ArkServicePlaceholder from "@/components/ArkServicePlaceholder";
// These integrations will use user-configured sources when implemented.
export default function ModsTrainersTab({ showTrainer, showMods }) {
  return <div className="space-y-4">
    {showTrainer && <ArkServicePlaceholder service="trainers" />}
    {showMods && <ArkServicePlaceholder service="mods" />}
  </div>;
}
