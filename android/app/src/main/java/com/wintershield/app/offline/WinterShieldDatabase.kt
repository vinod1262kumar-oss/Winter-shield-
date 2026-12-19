package com.wintershield.app.offline

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [HelpRequestEntity::class, HelpRequestOutboxEntity::class],
    version = 1,
    exportSchema = false
)
abstract class WinterShieldDatabase : RoomDatabase() {
    abstract fun helpRequestDao(): HelpRequestDao

    companion object {
        @Volatile
        private var instance: WinterShieldDatabase? = null

        fun get(context: Context): WinterShieldDatabase =
            instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    WinterShieldDatabase::class.java,
                    "wintershield.db"
                ).build().also { instance = it }
            }
    }
}
