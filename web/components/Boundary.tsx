'use client'
import { Component, type ReactNode } from 'react'

/** One part that breaks must not take the page with it. */
export class Boundary extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false }
  static getDerivedStateFromError() {
    return { broken: true }
  }
  override render() {
    return this.state.broken ? <div className="quiet"><b>This part could not be shown.</b><p>Load the page again. The rest of it works.</p></div> : this.props.children
  }
}
