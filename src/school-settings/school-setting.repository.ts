import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { BaseRepository } from '../common/repositories/base.repository';
import { SchoolSetting, SchoolSettingDocument } from './schemas/school-setting.schema';

@Injectable()
export class SchoolSettingRepository extends BaseRepository<SchoolSettingDocument> {
  constructor(
    @InjectModel(SchoolSetting.name)
    private readonly schoolSettingModel: Model<SchoolSettingDocument>,
  ) {
    super(schoolSettingModel);
  }

  async findActive(): Promise<SchoolSettingDocument | null> {
    const activeDs = await this.schoolSettingModel.findOne({ key: 'site_datasource' }).lean().exec();
    if (activeDs) return activeDs as any;

    const anySetting = await this.schoolSettingModel.findOne().lean().exec();
    if (anySetting) return anySetting as any;

    return null;
  }

  async purgeExcept(keepId: string): Promise<any> {
    return this.schoolSettingModel.deleteMany({ _id: { $ne: keepId } }).exec();
  }

  async updatePartialByKey(key: string, setOps: Record<string, any>): Promise<any> {
    return this.schoolSettingModel.updateOne(
      { key },
      { $set: setOps },
      { upsert: true }
    ).exec();
  }
}
