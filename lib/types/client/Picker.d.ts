import type { ReactElement, ReactNode } from 'react';
interface PickerProps {
    label: string;
    value: string;
    disabled?: boolean | undefined;
    className?: string;
    panelClassName?: string;
    grouped?: boolean;
    children: (close: () => void) => ReactNode;
}
/** Shared focus, positioning and dismissal for all three notification pickers. */
export declare function Picker(props: PickerProps): ReactElement;
export {};
