import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export const ALLOWED_VISITOR_SOURCES = [
  'https://ips-web.ezsoftapp.in',
  'https://indian-public-school.devs.surf',
] as const;

export type VisitorSource = (typeof ALLOWED_VISITOR_SOURCES)[number];

export type VisitorDocument = Visitor & Document;

@Schema({ timestamps: true })
export class Visitor {
  @Prop({
    type: String,
    required: true,
    unique: true,
    index: true,
    trim: true,
    enum: ALLOWED_VISITOR_SOURCES,
  })
  source!: VisitorSource;

  @Prop({
    type: Number,
    required: true,
    default: 0,
    min: 0,
  })
  visitCount!: number;
}

export const VisitorSchema = SchemaFactory.createForClass(Visitor);
