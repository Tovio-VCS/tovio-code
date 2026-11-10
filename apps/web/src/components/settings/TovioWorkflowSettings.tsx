import {
  TovioTranscriptMode,
  tovioTranscriptLabels,
  tovioTranscriptModeFromLegacy,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";
import { SettingsSection, SettingsRow } from "./settingsLayout";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Input } from "../ui/input";

const isTranscriptMode = Schema.is(TovioTranscriptMode);

export function TovioWorkflowSettings() {
  const settings = useScopedSettings();
  const update = useUpdateScopedSettings();
  return (
    <SettingsSection title="Tovio workflow">
      <SettingsRow
        title="Share completed work"
        serverScoped
        settingKeys={["tovioAutomation"]}
        description="After completed tasks publishes work to the configured remote when the agent explicitly marks the whole task ready. The first proposal still needs a sharing request. Approval and landing stay with you."
        control={
          <Select
            value={settings.tovioAutomation}
            onValueChange={(value) => {
              if (value === "on-request" || value === "after-task")
                update({ tovioAutomation: value });
            }}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="on-request">When asked to share</SelectItem>
              <SelectItem value="after-task">After completed tasks</SelectItem>
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title="Attach agent transcript"
        serverScoped
        settingKeys={["tovioTranscriptMode", "tovioAttachTranscript"]}
        description="Choose what to save with a change. Visible prompts and replies covers completed turns since this chat’s last successful commit. Hidden reasoning, tool output, inherited chats, and attachment contents stay out. Repository policy can limit capture further. Use More actions to set a different level for one task."
        control={
          <Select
            items={tovioTranscriptLabels}
            value={
              settings.tovioTranscriptMode ??
              tovioTranscriptModeFromLegacy(settings.tovioAttachTranscript)
            }
            onValueChange={(value) => {
              if (isTranscriptMode(value)) update({ tovioTranscriptMode: value });
            }}
          >
            <SelectTrigger aria-label="Attach agent transcript">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {Object.entries(tovioTranscriptLabels).map(([mode, label]) => (
                <SelectItem key={mode} value={mode}>
                  {label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title="Target lane"
        serverScoped
        settingKeys={["tovioTargetLane"]}
        description="Leave blank to use the repository's configured upstream. Choose the target before starting work when the repository has no upstream."
        control={
          <Input
            aria-label="Tovio target lane"
            key={settings.tovioTargetLane}
            defaultValue={settings.tovioTargetLane}
            onBlur={(event) => {
              const target = event.target.value.trim();
              if (target !== settings.tovioTargetLane) update({ tovioTargetLane: target });
            }}
          />
        }
      />
    </SettingsSection>
  );
}
