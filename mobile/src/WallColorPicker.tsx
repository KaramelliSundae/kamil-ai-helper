import { Box, FilterChip, FlowRow, Surface, Text, useMaterialColors } from '@expo/ui/jetpack-compose';
import { fillMaxWidth, height, width } from '@expo/ui/jetpack-compose/modifiers';

import { WALL_PRESETS } from './roomPrefs';
import { rounded } from './ui';

/** Compact Material 3 color-chip row for choosing Kamil's room wall color. */
export function WallColorPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const colors = useMaterialColors();
  return (
    <FlowRow modifiers={[fillMaxWidth()]} horizontalArrangement={{ spacedBy: 8 }} verticalArrangement={{ spacedBy: 6 }}>
      {WALL_PRESETS.map((preset) => {
        const swatch = preset.hex === 'dynamic' ? String(colors.secondaryContainer) : preset.hex;
        return (
          <FilterChip key={preset.id} selected={value === preset.id} onClick={() => onChange(preset.id)}>
            <FilterChip.LeadingIcon>
              <Surface color={swatch} shape={rounded(50)} modifiers={[width(14), height(14)]}>
                <Box />
              </Surface>
            </FilterChip.LeadingIcon>
            <FilterChip.Label>
              <Text>{preset.label}</Text>
            </FilterChip.Label>
          </FilterChip>
        );
      })}
    </FlowRow>
  );
}
