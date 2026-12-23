/** The Clavis mark: two parts that only fit each other. It takes the colour of the text around it. */
export const MARK = 'M314.25 633.75V486.5Q314.25 450.5 339.7 425.0L434.3 330.4Q464 300.75 506.0 300.75H839.5L938.25 398L864.5 471H585L506.75 549H420.5V633.75ZM314.25 662V767.5Q314.25 803.5 339.7 829.0L433.8 923.3Q463.5 953 505.5 953H838.5L939.25 852.5L862.75 776.25H584.75L531.75 723.5V574.75H444.5V662Z'
export const Logo = () => (
  <svg className="mark" viewBox="314 300 626 654" aria-hidden="true">
    <path fill="currentColor" d={MARK} />
  </svg>
)
