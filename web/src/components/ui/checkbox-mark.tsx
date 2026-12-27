/** Base UI 和原生复选框共用图形，状态和键盘交互由各自的控件处理。 */
export function CheckboxMark({ indeterminate = false }: { indeterminate?: boolean }) {
  return (
    <svg
      aria-hidden='true'
      width='14'
      height='14'
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='2'
      strokeLinecap='round'
      strokeLinejoin='round'
    >
      <path d={indeterminate ? 'M5 12h14' : 'M5 14L8.5 17.5L19 6.5'} />
    </svg>
  )
}
