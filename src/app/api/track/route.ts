import { NextResponse } from 'next/server'

export async function POST() {
  return NextResponse.json(
    { error: 'This analytics endpoint has been retired' },
    { status: 410 }
  )
}
