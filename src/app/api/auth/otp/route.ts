import { NextResponse } from 'next/server';

export function POST() {
  return NextResponse.json({error:'Use the email and password sign-in for your panel.'}, {status:410});
}
